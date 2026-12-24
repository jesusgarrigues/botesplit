import { db, getSetting, setSetting } from '../db/index.js';
import { encryptSecret, rand } from '../lib/crypto.js';
import { METHODS, BUILTIN, defaultMethodsFor, effectiveMethods } from '../../shared/payment-methods.js';
import { isCountry } from '../../shared/countries.js';
import { paymentConfig } from '../services/ledger.js';
import { aiConfig, assertSafeUrl } from '../services/ai.js';
import { bad, notFound } from '../lib/errors.js';
import { parse, z, text } from '../lib/validate.js';
import { requireAdmin, validatePassword, setPassword, registrationOpen, throttle } from '../services/auth.js';
import { mailConfig, send } from '../services/channels.js';
import { whatsappConfig } from '../services/whatsapp.js';
import { translatorFor } from '../lib/i18n.js';
import { loadGroup, groupData } from '../services/groups.js';
import { enabledTypes, NOTIF_TYPES } from '../services/notify.js';
import { audit } from '../services/audit.js';
import { computeBalances } from '../../shared/finance.js';
import { groupSummary } from './groups.js';
import { origin } from './passkeys.js';
import { clearOidcCache } from './oidc.js';

const provOut = ({ client_secret_enc, ...p }) => ({ ...p, has_secret: !!client_secret_enc });
const providerSchema = z.object({
  slug: z.string().toLowerCase().regex(/^[a-z0-9-]{2,30}$/, 'Identifier: 2-30 lowercase letters, digits or hyphens'), name: text(60, { min: 1 }),
  issuer: z.string().trim().url('El emisor (issuer) debe ser una URL').refine((u) => /^https?:\/\//.test(u), 'El emisor debe ser http(s)'), client_id: text(300, { min: 1 }),
  client_secret: text(500).optional(), scopes: text(200).default('openid profile email'), enabled: z.boolean().default(true), auto_register: z.boolean().default(true), link_by_email: z.boolean().default(false),
});

export default async function adminRoutes(app) {
  // The administration area sees ALL groups (read-only + deletion). User mode only sees their own.
  app.get('/api/admin/stats', async (req) => { requireAdmin(req); const n = (t) => db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n; return { users: n('users'), groups: n('groups'), expenses: n('expenses'), passkeys: n('passkeys'), tokens: n('api_tokens') }; });
  app.get('/api/admin/groups', async (req) => {
    requireAdmin(req);
    return db.prepare('SELECT g.*, u.display_name owner_name FROM groups g LEFT JOIN users u ON u.id=g.owner_id ORDER BY g.id DESC').all()
      .map((g) => ({ ...groupSummary(g, null), owner_name: g.owner_name, created_at: g.created_at, expenses: db.prepare('SELECT COUNT(*) n FROM expenses WHERE group_id=?').get(g.id).n }));
  });
  app.get('/api/admin/groups/:id', async (req) => {
    const a = requireAdmin(req); const g = loadGroup(Number(req.params.id)); const d = groupData(g.id); delete d.group.invite_code;
    audit('admin.group.view', { req, user: a, detail: `${g.id} ${g.name}` });
    return { ...d, ...computeBalances(d) };
  });
  app.delete('/api/admin/groups/:id', async (req) => { const a = requireAdmin(req); const g = loadGroup(Number(req.params.id)); db.prepare('DELETE FROM groups WHERE id=?').run(g.id); audit('admin.group.delete', { req, user: a, detail: `${g.id} ${g.name}` }); return { ok: true }; });

  app.get('/api/admin/users', async (req) => {
    requireAdmin(req);
    return db.prepare(`SELECT id,username,email,display_name,role,disabled,created_at,(SELECT COUNT(*) FROM members WHERE user_id=users.id) groups,(SELECT COUNT(*) FROM passkeys WHERE user_id=users.id) passkeys,(password_hash IS NOT NULL) has_password FROM users ORDER BY id`).all();
  });
  app.patch('/api/admin/users/:id', async (req) => {
    const a = requireAdmin(req); const t = db.prepare('SELECT * FROM users WHERE id=?').get(Number(req.params.id)); if (!t) throw notFound();
    const b = parse(z.object({ role: z.enum(['admin', 'user']), disabled: z.boolean(), password: z.string().max(200) }).partial(), req.body);
    if (t.id === a.id && (b.disabled || (b.role && b.role !== 'admin'))) throw bad('You cannot remove your own administrator access');
    if (b.role) db.prepare('UPDATE users SET role=? WHERE id=?').run(b.role, t.id);
    if (b.disabled !== undefined) { db.prepare('UPDATE users SET disabled=? WHERE id=?').run(b.disabled ? 1 : 0, t.id); if (b.disabled) db.prepare('DELETE FROM sessions WHERE user_id=?').run(t.id); }
    if (b.password) { validatePassword(b.password, t.username); await setPassword(t.id, b.password); db.prepare('DELETE FROM sessions WHERE user_id=?').run(t.id); }
    audit('admin.user.update', { req, user: a, detail: `${t.username}: ${Object.keys(b).map((k) => (k === 'password' ? 'password' : `${k}=${b[k]}`)).join(', ')}` });
    return { ok: true };
  });

  app.get('/api/admin/settings', async (req) => {
    requireAdmin(req); const en = enabledTypes();
    return { app_name: getSetting('app_name', 'BoteSplit'), registration_enabled: registrationOpen(), password_login_enabled: getSetting('password_login_enabled', true), push_enabled: getSetting('push_enabled', true),
      notifications: Object.entries(NOTIF_TYPES).map(([k, v]) => ({ type: k, label: v.label, gated: v.gated, enabled: en[k] })) };
  });
  app.put('/api/admin/settings', async (req) => {
    const a = requireAdmin(req);
    const b = parse(z.object({ app_name: text(40, { min: 1 }), registration_enabled: z.boolean(), password_login_enabled: z.boolean(), push_enabled: z.boolean(), notifications: z.array(z.object({ type: z.string(), enabled: z.boolean() })) }).partial(), req.body);
    if (b.app_name) setSetting('app_name', b.app_name);
    if (b.registration_enabled !== undefined) setSetting('registration_enabled', b.registration_enabled);
    if (b.password_login_enabled !== undefined) {
      if (!b.password_login_enabled && !db.prepare('SELECT 1 FROM oidc_providers WHERE enabled=1').get()) throw bad('Set up a federated provider first or you will lock yourself out');
      setSetting('password_login_enabled', b.password_login_enabled);
    }
    if (b.push_enabled !== undefined) setSetting('push_enabled', b.push_enabled);
    if (b.notifications) { const cfg = getSetting('notif_enabled', {}); for (const n of b.notifications) if (NOTIF_TYPES[n.type]) cfg[n.type] = n.enabled; setSetting('notif_enabled', cfg); }
    audit('admin.settings.update', { req, user: a, detail: Object.keys(b).join(',') }); return { ok: true };
  });

  app.get('/api/admin/providers', async (req) => { requireAdmin(req); return db.prepare('SELECT * FROM oidc_providers ORDER BY id').all().map(provOut); });
  app.post('/api/admin/providers', async (req) => {
    const a = requireAdmin(req); const p = parse(providerSchema, req.body);
    if (db.prepare('SELECT 1 FROM oidc_providers WHERE slug=?').get(p.slug)) throw bad('A provider with that identifier already exists');
    const r = db.prepare('INSERT INTO oidc_providers(slug,name,issuer,client_id,client_secret_enc,scopes,enabled,auto_register,link_by_email) VALUES(?,?,?,?,?,?,?,?,?)').run(p.slug, p.name, p.issuer, p.client_id, encryptSecret(p.client_secret || ''), p.scopes, +p.enabled, +p.auto_register, +p.link_by_email);
    audit('admin.provider.create', { req, user: a, detail: p.slug });
    return { id: Number(r.lastInsertRowid), redirect_uri: `${origin(req)}/auth/oidc/${p.slug}/callback` };
  });
  app.put('/api/admin/providers/:id', async (req) => {
    const a = requireAdmin(req); const old = db.prepare('SELECT * FROM oidc_providers WHERE id=?').get(Number(req.params.id)); if (!old) throw notFound();
    const p = parse(providerSchema, req.body); clearOidcCache();
    db.prepare('UPDATE oidc_providers SET slug=?,name=?,issuer=?,client_id=?,client_secret_enc=?,scopes=?,enabled=?,auto_register=?,link_by_email=? WHERE id=?')
      .run(p.slug, p.name, p.issuer, p.client_id, p.client_secret ? encryptSecret(p.client_secret) : old.client_secret_enc, p.scopes, +p.enabled, +p.auto_register, +p.link_by_email, old.id);
    audit('admin.provider.update', { req, user: a, detail: p.slug }); return { ok: true };
  });
  app.delete('/api/admin/providers/:id', async (req) => { const a = requireAdmin(req); db.prepare('DELETE FROM oidc_providers WHERE id=?').run(Number(req.params.id)); clearOidcCache(); audit('admin.provider.delete', { req, user: a, detail: req.params.id }); return { ok: true }; });

  // ---- Settlement payment methods: by default those used in the installation country; the admin can enable others or add custom ones ----
  const methodsPayload = () => { const c = paymentConfig(); return { country: c.country, auto: c.enabled === null, enabled: effectiveMethods(c).map((m) => m.id), custom: c.custom, defaults: defaultMethodsFor(c.country),
    catalogue: [...Object.keys(BUILTIN).map((id) => ({ id, kind: BUILTIN[id].kind, countries: [] })), ...METHODS.map((m) => ({ id: m.id, name: m.name, kind: 'app', countries: m.countries }))] }; };
  app.get('/api/admin/payment-methods', async (req) => { requireAdmin(req); return methodsPayload(); });
  app.put('/api/admin/payment-methods', async (req) => {
    const a = requireAdmin(req);
    const b = parse(z.object({ country: z.string().length(2).nullable(), auto: z.boolean(), enabled: z.array(z.string().max(40)).max(200), custom: z.array(z.object({ id: z.string().max(40).optional(), name: text(40, { min: 1 }) })).max(30) }).partial(), req.body);
    if (b.country !== undefined) { if (b.country && !isCountry(b.country)) throw bad('Invalid country'); setSetting('country', b.country ? b.country.toUpperCase() : null); }
    let created = [];
    if (b.custom) { const list = b.custom.map((m) => ({ id: m.id && /^c_[a-z0-9]+$/.test(m.id) ? m.id : `c_${rand(5).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`, name: m.name, fresh: !m.id })); created = list.filter((m) => m.fresh).map((m) => m.id); setSetting('payment_methods_custom', list.map(({ id, name }) => ({ id, name }))); }
    if (b.auto === true) setSetting('payment_methods_enabled', null);
    else if (b.enabled) { const known = new Set([...Object.keys(BUILTIN), ...METHODS.map((m) => m.id), ...paymentConfig().custom.map((m) => m.id)]); setSetting('payment_methods_enabled', [...b.enabled, ...created].filter((id) => known.has(id))); }
    else if (created.length && paymentConfig().enabled) setSetting('payment_methods_enabled', [...paymentConfig().enabled, ...created]); // a freshly added custom method starts enabled
    audit('admin.payment-methods.update', { req, user: a, detail: `${paymentConfig().country} auto=${paymentConfig().enabled === null}` }); return methodsPayload();
  });

  // ---- Optional AI receipt reading (off by default) ----
  const aiOut = () => { const c = aiConfig(); return { enabled: !!c.enabled, type: c.type || 'anthropic', base_url: c.base_url || '', model: c.model || '', allow_private: !!c.allow_private, has_key: !!c.api_key_enc }; };
  app.get('/api/admin/ai', async (req) => { requireAdmin(req); return aiOut(); });
  app.put('/api/admin/ai', async (req) => {
    const a = requireAdmin(req); const old = aiConfig();
    const b = parse(z.object({ enabled: z.boolean(), type: z.enum(['anthropic', 'openai']), base_url: z.string().trim().max(300), model: text(100), api_key: text(500), allow_private: z.boolean() }).partial(), req.body);
    const next = { ...old, ...b }; delete next.api_key;
    if (b.api_key) next.api_key_enc = encryptSecret(b.api_key);
    if (next.enabled) { if (!next.model) throw bad('Invalid value'); const base = next.base_url || (next.type === 'anthropic' ? 'https://api.anthropic.com' : ''); if (!base) throw bad('Invalid URL'); await assertSafeUrl(base, !!next.allow_private); }
    setSetting('ai_provider', next); audit('admin.ai.update', { req, user: a, detail: `enabled=${!!next.enabled} type=${next.type}` }); return aiOut();
  });

  // ---- Email delivery (Resend or SMTP). The key or password is write-only: it is encrypted at rest and never returned. ----
  const mailOut = () => { const { source, type, from, host = '', port = 587, user = '' } = mailConfig(); return { source, type, from, host, port, user }; };
  const sender = z.string().trim().max(200).refine((v) => !/[\r\n]/.test(v) && z.string().email().safeParse(v.match(/^[^<>]*<([^<>]+)>$/)?.[1] ?? v).success, 'Invalid email');
  app.get('/api/admin/mail', async (req) => { requireAdmin(req); return mailOut(); });
  app.put('/api/admin/mail', async (req) => {
    const a = requireAdmin(req); const b = parse(z.object({ type: z.enum(['resend', 'smtp']).default('resend'), from: sender, api_key: text(500).optional(),
      host: z.string().trim().toLowerCase().regex(/^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/).optional(), port: z.union([z.literal(465), z.literal(587), z.literal(2525)]).default(587), user: text(200).optional() }), req.body);
    const old = getSetting('mail_provider', null); const smtp = b.type === 'smtp';
    if (smtp && (!b.host || !b.user)) throw bad('Invalid value');
    // Never send a stored credential to a different service, server or account.
    const same = old && (old.type || 'resend') === b.type && (!smtp || (old.host === b.host && old.user === b.user));
    // Google shows app passwords in groups separated by spaces that are not part of the password.
    const secret = b.api_key && smtp && b.host === 'smtp.gmail.com' ? b.api_key.replace(/\s/g, '') : b.api_key;
    const api_key_enc = secret ? encryptSecret(secret) : same ? old.api_key_enc : null;
    if (!api_key_enc) throw bad('Invalid value');
    setSetting('mail_provider', { type: b.type, from: b.from, api_key_enc, ...(smtp ? { host: b.host, port: b.port, user: b.user } : {}) });
    audit('admin.mail.update', { req, user: a, detail: `type=${b.type} from=${b.from}${smtp ? ` host=${b.host}` : ''}${b.api_key ? ' key=changed' : ''}` }); return mailOut();
  });
  app.delete('/api/admin/mail', async (req) => { const a = requireAdmin(req); setSetting('mail_provider', null); audit('admin.mail.delete', { req, user: a }); return mailOut(); });
  app.post('/api/admin/mail/test', async (req) => {
    const a = requireAdmin(req);
    if (!mailConfig().source) throw bad('Provider not configured');
    if (!a.email) throw bad('Add your email address in Profile first');
    throttle(`mail-test|${a.id}`, 10);
    try { await send('email', a.email, translatorFor(a.locale).t('Email delivery works.')); } catch { throw bad('Delivery failed. Check the address and try again.'); }
    return { email: a.email };
  });

  // ---- Phone confirmation by inbound WhatsApp message (WAHA webhook). The HMAC key is generated here and shown once. ----
  app.get('/api/admin/whatsapp', async (req) => { requireAdmin(req); return { number: whatsappConfig()?.number || '' }; });
  app.put('/api/admin/whatsapp', async (req) => {
    const a = requireAdmin(req); const { number } = parse(z.object({ number: z.string().trim().transform((v) => v.replace(/[ ()-]/g, '')).pipe(z.string().regex(/^\+[1-9]\d{6,14}$/)) }), req.body);
    const old = whatsappConfig(); const key = old ? undefined : rand(32);
    setSetting('whatsapp_confirm', { number, api_key_enc: old ? old.api_key_enc : encryptSecret(key) });
    audit('admin.whatsapp.update', { req, user: a }); return { number, key, url: `${origin(req)}/webhooks/whatsapp` };
  });
  app.delete('/api/admin/whatsapp', async (req) => { const a = requireAdmin(req); setSetting('whatsapp_confirm', null); db.prepare('DELETE FROM phone_challenges').run(); audit('admin.whatsapp.delete', { req, user: a }); return { number: '' }; });

  app.get('/api/admin/audit', async (req) => { requireAdmin(req); return db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 200').all(); });
}
