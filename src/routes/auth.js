import { requestReset, completeReset } from '../services/recovery.js';
import { channelConfig } from '../services/channels.js';
import { db, getSetting } from '../db/index.js';
import { config } from '../config.js';
import { verifyPassword, dummyVerify, hashPassword } from '../lib/crypto.js';
import { HttpError, bad, forbidden, notFound } from '../lib/errors.js';
import { parse, z, text, currency, color } from '../lib/validate.js';
import { CATEGORIES } from '../../shared/finance.js';
import { createSession, clearSession, requireUser, publicUser, throttle, clearThrottle, validateUsername, validatePassword, checkPassword, registrationOpen, userCount, currentSessionId } from '../services/auth.js';
import { insertUser, exportUserData, exportUserArchive, deleteAccount } from '../services/accounts.js';
import { audit } from '../services/audit.js';
import { requestLocale } from '../lib/i18n.js';
import { SUPPORTED, parseAcceptLanguage } from '../../shared/i18n.js';
import { isCountry } from '../../shared/countries.js';
import { effectiveMethods } from '../../shared/payment-methods.js';
import { paymentConfig } from '../services/ledger.js';
import { aiConfig } from '../services/ai.js';
import { whatsappConfig } from '../services/whatsapp.js';
import { setSetting } from '../db/index.js';

const authLimit = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };

const phone = z.string().trim().transform((v) => v.replace(/[ ()-]/g, '')).pipe(z.string().regex(/^\+[1-9]\d{6,14}$/).or(z.literal('')));
export default async function authRoutes(app) {
  app.get('/healthz', async () => ({ ok: true }));

  app.get('/api/config', async () => ({
    channels: channelConfig(), app_name: getSetting('app_name', 'BoteSplit'),
    first_run: userCount() === 0,
    registration_enabled: registrationOpen() || userCount() === 0,
    password_login: getSetting('password_login_enabled', true),
    providers: db.prepare('SELECT slug,name FROM oidc_providers WHERE enabled=1 ORDER BY name').all(),
    categories: CATEGORIES,
    country: paymentConfig().country,
    payment_methods: effectiveMethods(paymentConfig()),
    ai_receipts: !!aiConfig().enabled,
    whatsapp_confirm: !!whatsappConfig(),
    version: process.env.APP_VERSION || undefined,
  }));

  app.post('/api/register', authLimit, async (req, reply) => {
    const first = userCount() === 0;
    if (!first && !registrationOpen()) throw forbidden('Registration is closed. Ask the administrator for access.');
    if (!first && !getSetting('password_login_enabled', true)) throw forbidden('Password registration is disabled');
    const b = parse(z.object({ username: z.string(), password: z.string(), display_name: text(60).default(''), phone: phone.optional(), email: z.string().trim().email('Invalid email').max(120).or(z.literal('')).default('') }), req.body);
    validateUsername(b.username); validatePassword(b.password, b.username);
    throttle(`reg|${req.ip}`, 10, 60 * 60e3);
    if (db.prepare('SELECT 1 FROM users WHERE username=?').get(b.username)) throw bad('That username already exists');
    const u = await insertUser(b);
    const loc = requestLocale(req); db.prepare('UPDATE users SET locale=? WHERE id=?').run(loc, u.id); u.locale = loc;
    if (first && !paymentConfig().country) { // installation country: guessed from the first administrator's browser region; editable in the admin area
      const region = parseAcceptLanguage(req.headers['accept-language']).map((t) => t.split('-')[1]).find((r) => r && isCountry(r)); if (region) setSetting('country', region.toUpperCase());
    }
    createSession(reply, req, u.id); audit('register', { req, user: u, detail: u.role });
    return publicUser(u);
  });

  app.post('/api/password/request', authLimit, async (req) => {
    const { username } = parse(z.object({ username: z.string().trim().min(1).max(64) }), req.body);
    return requestReset(username, req.ip);
  });
  app.post('/api/password/reset', authLimit, async req => completeReset(req, parse(z.object({
    challenge: z.string().length(43), code: z.string().regex(/^\d{6}$/), password: z.string().max(200),
  }), req.body)));

  app.post('/api/login', authLimit, async (req, reply) => {
    if (!getSetting('password_login_enabled', true)) throw forbidden('Password sign-in is disabled');
    const { username, password } = parse(z.object({ username: z.string().max(64), password: z.string().max(200) }), req.body);
    const key = `login|${req.ip}|${username.toLowerCase()}`; throttle(key);
    const u = db.prepare('SELECT * FROM users WHERE username=?').get(username);
    const ok = u ? await checkPassword(u, password) : (await dummyVerify(password), false); // same cost whether or not the user exists
    if (!ok || u.disabled) { audit('login.fail', { req, detail: username.slice(0, 40) }); throw new HttpError(401, 'Incorrect username or password'); }
    clearThrottle(key); createSession(reply, req, u.id); audit('login.ok', { req, user: u });
    return publicUser(u);
  });

  app.post('/api/logout', async (req, reply) => { clearSession(reply, req); return { ok: true }; });
  app.get('/api/me', async (req) => publicUser(requireUser(req)));

  app.patch('/api/me', async (req) => {
    const u = requireUser(req);
    const b = parse(z.object({ current: z.string().max(200), display_name: text(60, { min: 1 }), phone: phone.optional(), email: z.string().trim().email('Invalid email').max(120).or(z.literal('')), currency, theme: z.enum(['auto', 'light', 'dark']), color, locale_pref: z.enum(['auto', ...SUPPORTED]), locale: z.enum(SUPPORTED) }).partial(), req.body);
    const n = { ...u, ...b, email: b.email === undefined ? u.email : b.email || null };
    if (u.password_hash && n.email !== u.email) {
      const key = 'email-change|' + u.id;
      throttle(key);
      if (!await verifyPassword(b.current || '', u.password_hash)) throw forbidden('The current password is incorrect');
      if (requireUser(req).password_hash !== u.password_hash) throw forbidden('The current password is incorrect');
      clearThrottle(key);
    }
    db.prepare('UPDATE users SET display_name=?,color=?,currency=?,theme=?,email=?,phone=?,locale_pref=?,locale=? WHERE id=?').run(n.display_name, n.color, n.currency, n.theme, n.email, n.phone || null, n.locale_pref, n.locale, u.id);
    return publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(u.id));
  });

  app.post('/api/me/password', authLimit, async (req, reply) => {
    const u = requireUser(req); const { current, password } = parse(z.object({ current: z.string().max(200).optional(), password: z.string().max(200) }), req.body);
    validatePassword(password, u.username);
    if (u.password_hash && !(await verifyPassword(current || '', u.password_hash))) throw forbidden('The current password is incorrect');
    const hash = await hashPassword(password);
    if (!db.prepare('UPDATE users SET password_hash=? WHERE id=? AND password_hash IS ? AND disabled=0').run(hash, u.id, u.password_hash).changes) throw forbidden('The current password is incorrect');
    const keep = currentSessionId(req); db.prepare('DELETE FROM sessions WHERE user_id=? AND id<>?').run(u.id, keep ?? -1); // signs out the other sessions
    audit('password.change', { req, user: u }); void reply;
    return { ok: true };
  });

  // Sesiones activas: ver y cerrar
  app.get('/api/me/sessions', async (req) => {
    const u = requireUser(req); const cur = currentSessionId(req);
    return db.prepare('SELECT id,created_at,last_seen_at,ua FROM sessions WHERE user_id=? ORDER BY last_seen_at DESC').all(u.id).map((s) => ({ ...s, current: s.id === cur, last_seen_at: new Date(s.last_seen_at).toISOString() }));
  });
  app.delete('/api/me/sessions/:id', async (req) => { const u = requireUser(req); db.prepare('DELETE FROM sessions WHERE id=? AND user_id=?').run(Number(req.params.id), u.id); return { ok: true }; });

  // GDPR: portability and erasure
  app.get('/api/me/export', async (req, reply) => {
    const u = requireUser(req); audit('account.export', { req, user: u });
    reply.header('content-disposition', 'attachment; filename="botesplit-mis-datos.json"'); return exportUserData(u);
  });
  app.get('/api/me/export.zip', async (req, reply) => {
    const u = requireUser(req); audit('account.export', { req, user: u });
    reply.header('content-disposition', 'attachment; filename="botesplit-my-data.zip"').type('application/zip');
    return exportUserArchive(u);
  });
  app.delete('/api/me', authLimit, async (req, reply) => {
    const u = requireUser(req); const b = parse(z.object({ confirm: z.string(), password: z.string().max(200).optional() }), req.body);
    if (b.confirm !== u.username) throw bad('Type your username to confirm');
    if (u.password_hash && !(await verifyPassword(b.password || '', u.password_hash))) throw forbidden('Incorrect password');
    if (u.role === 'admin' && db.prepare("SELECT COUNT(*) n FROM users WHERE role='admin' AND disabled=0").get().n <= 1) throw bad('You are the only administrator: appoint another one before deleting your account');
    audit('account.delete', { req, user: u }); deleteAccount(u); clearSession(reply, req);
    return { ok: true };
  });
  void notFound; void config;
}
