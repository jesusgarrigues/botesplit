import { db, getSetting } from '../db/index.js';
import { config } from '../config.js';
import { verifyPassword, dummyVerify } from '../lib/crypto.js';
import { HttpError, bad, forbidden, notFound } from '../lib/errors.js';
import { parse, z, text, currency, color } from '../lib/validate.js';
import { CATEGORIES } from '../../shared/finance.js';
import { createSession, clearSession, requireUser, publicUser, throttle, clearThrottle, validateUsername, validatePassword, setPassword, checkPassword, registrationOpen, userCount, currentSessionId } from '../services/auth.js';
import { insertUser, exportUserData, deleteAccount } from '../services/accounts.js';
import { audit } from '../services/audit.js';

const authLimit = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };

export default async function authRoutes(app) {
  app.get('/healthz', async () => ({ ok: true }));

  app.get('/api/config', async () => ({
    app_name: getSetting('app_name', 'Escote'),
    first_run: userCount() === 0,
    registration_enabled: registrationOpen() || userCount() === 0,
    password_login: getSetting('password_login_enabled', true),
    providers: db.prepare('SELECT slug,name FROM oidc_providers WHERE enabled=1 ORDER BY name').all(),
    categories: CATEGORIES,
    version: process.env.APP_VERSION || undefined,
  }));

  app.post('/api/register', authLimit, async (req, reply) => {
    const first = userCount() === 0;
    if (!first && !registrationOpen()) throw forbidden('El registro está cerrado. Pide acceso al administrador.');
    if (!first && !getSetting('password_login_enabled', true)) throw forbidden('El registro con contraseña está desactivado');
    const b = parse(z.object({ username: z.string(), password: z.string(), display_name: text(60).default(''), email: z.string().trim().email('Email no válido').max(120).or(z.literal('')).default('') }), req.body);
    validateUsername(b.username); validatePassword(b.password, b.username);
    throttle(`reg|${req.ip}`, 10, 60 * 60e3);
    if (db.prepare('SELECT 1 FROM users WHERE username=?').get(b.username)) throw bad('Ese usuario ya existe');
    const u = await insertUser(b);
    createSession(reply, req, u.id); audit('register', { req, user: u, detail: u.role });
    return publicUser(u);
  });

  app.post('/api/login', authLimit, async (req, reply) => {
    if (!getSetting('password_login_enabled', true)) throw forbidden('El acceso con contraseña está desactivado');
    const { username, password } = parse(z.object({ username: z.string().max(64), password: z.string().max(200) }), req.body);
    const key = `login|${req.ip}|${username.toLowerCase()}`; throttle(key);
    const u = db.prepare('SELECT * FROM users WHERE username=?').get(username);
    const ok = u ? await checkPassword(u, password) : (await dummyVerify(password), false); // mismo coste exista o no el usuario
    if (!ok || u.disabled) { audit('login.fail', { req, detail: username.slice(0, 40) }); throw new HttpError(401, 'Usuario o contraseña incorrectos'); }
    clearThrottle(key); createSession(reply, req, u.id); audit('login.ok', { req, user: u });
    return publicUser(u);
  });

  app.post('/api/logout', async (req, reply) => { clearSession(reply, req); return { ok: true }; });
  app.get('/api/me', async (req) => publicUser(requireUser(req)));

  app.patch('/api/me', async (req) => {
    const u = requireUser(req);
    const b = parse(z.object({ display_name: text(60, { min: 1 }), email: z.string().trim().email('Email no válido').max(120).or(z.literal('')), currency, theme: z.enum(['auto', 'light', 'dark']), color }).partial(), req.body);
    const n = { ...u, ...b, email: b.email === undefined ? u.email : b.email || null };
    db.prepare('UPDATE users SET display_name=?,color=?,currency=?,theme=?,email=? WHERE id=?').run(n.display_name, n.color, n.currency, n.theme, n.email, u.id);
    return publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(u.id));
  });

  app.post('/api/me/password', authLimit, async (req, reply) => {
    const u = requireUser(req); const { current, password } = parse(z.object({ current: z.string().max(200).optional(), password: z.string().max(200) }), req.body);
    validatePassword(password, u.username);
    if (u.password_hash && !(await verifyPassword(current || '', u.password_hash))) throw forbidden('La contraseña actual no es correcta');
    await setPassword(u.id, password);
    const keep = currentSessionId(req); db.prepare('DELETE FROM sessions WHERE user_id=? AND id<>?').run(u.id, keep ?? -1); // cierra el resto de sesiones
    audit('password.change', { req, user: u }); void reply;
    return { ok: true };
  });

  // Sesiones activas: ver y cerrar
  app.get('/api/me/sessions', async (req) => {
    const u = requireUser(req); const cur = currentSessionId(req);
    return db.prepare('SELECT id,created_at,last_seen_at,ua FROM sessions WHERE user_id=? ORDER BY last_seen_at DESC').all(u.id).map((s) => ({ ...s, current: s.id === cur, last_seen_at: new Date(s.last_seen_at).toISOString() }));
  });
  app.delete('/api/me/sessions/:id', async (req) => { const u = requireUser(req); db.prepare('DELETE FROM sessions WHERE id=? AND user_id=?').run(Number(req.params.id), u.id); return { ok: true }; });

  // RGPD: portabilidad y supresión
  app.get('/api/me/export', async (req, reply) => {
    const u = requireUser(req); audit('account.export', { req, user: u });
    reply.header('content-disposition', 'attachment; filename="escote-mis-datos.json"'); return exportUserData(u);
  });
  app.delete('/api/me', authLimit, async (req, reply) => {
    const u = requireUser(req); const b = parse(z.object({ confirm: z.string(), password: z.string().max(200).optional() }), req.body);
    if (b.confirm !== u.username) throw bad('Escribe tu nombre de usuario para confirmar');
    if (u.password_hash && !(await verifyPassword(b.password || '', u.password_hash))) throw forbidden('Contraseña incorrecta');
    if (u.role === 'admin' && db.prepare("SELECT COUNT(*) n FROM users WHERE role='admin' AND disabled=0").get().n <= 1) throw bad('Eres el único administrador: nombra a otro antes de eliminar tu cuenta');
    audit('account.delete', { req, user: u }); deleteAccount(u); clearSession(reply, req);
    return { ok: true };
  });
  void notFound; void config;
}
