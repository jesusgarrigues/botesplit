import { db, getSetting, setSetting } from '../db/index.js';
import { encryptSecret } from '../lib/crypto.js';
import { bad, notFound } from '../lib/errors.js';
import { parse, z, text } from '../lib/validate.js';
import { requireAdmin, validatePassword, setPassword, registrationOpen } from '../services/auth.js';
import { loadGroup, groupData } from '../services/groups.js';
import { enabledTypes, NOTIF_TYPES } from '../services/notify.js';
import { audit } from '../services/audit.js';
import { computeBalances } from '../../shared/finance.js';
import { groupSummary } from './groups.js';
import { origin } from './passkeys.js';
import { clearOidcCache } from './oidc.js';

const provOut = ({ client_secret_enc, ...p }) => ({ ...p, has_secret: !!client_secret_enc });
const providerSchema = z.object({
  slug: z.string().toLowerCase().regex(/^[a-z0-9-]{2,30}$/, 'Identificador: 2-30 letras minúsculas, números o guiones'), name: text(60, { min: 1 }),
  issuer: z.string().trim().url('El emisor (issuer) debe ser una URL').refine((u) => /^https?:\/\//.test(u), 'El emisor debe ser http(s)'), client_id: text(300, { min: 1 }),
  client_secret: text(500).optional(), scopes: text(200).default('openid profile email'), enabled: z.boolean().default(true), auto_register: z.boolean().default(true), link_by_email: z.boolean().default(false),
});

export default async function adminRoutes(app) {
  // La zona de administración ve TODOS los grupos (solo lectura + borrado). El modo usuario solo ve los suyos.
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
    if (t.id === a.id && (b.disabled || (b.role && b.role !== 'admin'))) throw bad('No puedes quitarte tu propio acceso de administrador');
    if (b.role) db.prepare('UPDATE users SET role=? WHERE id=?').run(b.role, t.id);
    if (b.disabled !== undefined) { db.prepare('UPDATE users SET disabled=? WHERE id=?').run(b.disabled ? 1 : 0, t.id); if (b.disabled) db.prepare('DELETE FROM sessions WHERE user_id=?').run(t.id); }
    if (b.password) { validatePassword(b.password, t.username); await setPassword(t.id, b.password); db.prepare('DELETE FROM sessions WHERE user_id=?').run(t.id); }
    audit('admin.user.update', { req, user: a, detail: `${t.username}: ${Object.keys(b).map((k) => (k === 'password' ? 'password' : `${k}=${b[k]}`)).join(', ')}` });
    return { ok: true };
  });

  app.get('/api/admin/settings', async (req) => {
    requireAdmin(req); const en = enabledTypes();
    return { app_name: getSetting('app_name', 'Escote'), registration_enabled: registrationOpen(), password_login_enabled: getSetting('password_login_enabled', true), push_enabled: getSetting('push_enabled', true),
      notifications: Object.entries(NOTIF_TYPES).map(([k, v]) => ({ type: k, label: v.label, gated: v.gated, enabled: en[k] })) };
  });
  app.put('/api/admin/settings', async (req) => {
    const a = requireAdmin(req);
    const b = parse(z.object({ app_name: text(40, { min: 1 }), registration_enabled: z.boolean(), password_login_enabled: z.boolean(), push_enabled: z.boolean(), notifications: z.array(z.object({ type: z.string(), enabled: z.boolean() })) }).partial(), req.body);
    if (b.app_name) setSetting('app_name', b.app_name);
    if (b.registration_enabled !== undefined) setSetting('registration_enabled', b.registration_enabled);
    if (b.password_login_enabled !== undefined) {
      if (!b.password_login_enabled && !db.prepare('SELECT 1 FROM oidc_providers WHERE enabled=1').get()) throw bad('Configura antes un proveedor federado o te quedarás sin acceso');
      setSetting('password_login_enabled', b.password_login_enabled);
    }
    if (b.push_enabled !== undefined) setSetting('push_enabled', b.push_enabled);
    if (b.notifications) { const cfg = getSetting('notif_enabled', {}); for (const n of b.notifications) if (NOTIF_TYPES[n.type]) cfg[n.type] = n.enabled; setSetting('notif_enabled', cfg); }
    audit('admin.settings.update', { req, user: a, detail: Object.keys(b).join(',') }); return { ok: true };
  });

  app.get('/api/admin/providers', async (req) => { requireAdmin(req); return db.prepare('SELECT * FROM oidc_providers ORDER BY id').all().map(provOut); });
  app.post('/api/admin/providers', async (req) => {
    const a = requireAdmin(req); const p = parse(providerSchema, req.body);
    if (db.prepare('SELECT 1 FROM oidc_providers WHERE slug=?').get(p.slug)) throw bad('Ya existe un proveedor con ese identificador');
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

  app.get('/api/admin/audit', async (req) => { requireAdmin(req); return db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 200').all(); });
}
