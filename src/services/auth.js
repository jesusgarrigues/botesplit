import { db, getSetting } from '../db/index.js';
import { config, isSecureDeployment } from '../config.js';
import { rand, sha256, hashPassword, verifyPassword, needsRehash } from '../lib/crypto.js';
import { HttpError, bad, unauthorized, forbidden } from '../lib/errors.js';

const names = ['__Host-escote', 'escote'];
const isSecure = (req) => isSecureDeployment || req.protocol === 'https';

export function parseCookies(h = '') {
  const out = {};
  for (const part of h.split(';')) { const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim(); }
  return out;
}
const sessionToken = (req) => { const c = parseCookies(req.headers.cookie); return c[names[0]] || c[names[1]] || null; };

export function createSession(reply, req, userId) {
  const token = rand(32); const now = Date.now();
  db.prepare('INSERT INTO sessions(token_hash,user_id,last_seen_at,expires_at,ua) VALUES(?,?,?,?,?)')
    .run(sha256(token), userId, now, now + config.sessionAbsoluteDays * 864e5, String(req.headers['user-agent'] || '').slice(0, 200));
  const secure = isSecure(req);
  reply.header('set-cookie', `${secure ? names[0] : names[1]}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${config.sessionAbsoluteDays * 86400}${secure ? '; Secure' : ''}`);
}
export function clearSession(reply, req) {
  const t = sessionToken(req); if (t) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha256(t));
  const secure = isSecure(req);
  reply.header('set-cookie', `${secure ? names[0] : names[1]}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure ? '; Secure' : ''}`);
}
export const currentSessionId = (req) => { const t = sessionToken(req); return t ? db.prepare('SELECT id FROM sessions WHERE token_hash=?').get(sha256(t))?.id ?? null : null; };

export function userFromRequest(req) {
  const t = sessionToken(req); if (!t) return null;
  const h = sha256(t); const s = db.prepare('SELECT id,user_id,last_seen_at,expires_at FROM sessions WHERE token_hash=?').get(h);
  const now = Date.now();
  if (!s) return null;
  if (s.expires_at < now || now - s.last_seen_at > config.sessionIdleDays * 864e5) { db.prepare('DELETE FROM sessions WHERE id=?').run(s.id); return null; }
  if (now - s.last_seen_at > 5 * 60e3) db.prepare('UPDATE sessions SET last_seen_at=? WHERE id=?').run(now, s.id);
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(s.user_id);
  return u && !u.disabled ? u : null;
}

function expectedHost(req) {
  if (config.appUrl) return new URL(config.appUrl).host;
  return (config.trustProxy && req.headers['x-forwarded-host']) || req.headers.host;
}
/** Defensa CSRF en profundidad: cabecera propia + Sec-Fetch-Site + Origin coherentes con el host. */
function checkCsrf(req) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
  if (req.headers['x-requested-with'] !== 'escote') throw forbidden('Cabecera de seguridad ausente');
  const site = req.headers['sec-fetch-site'];
  if (site && !['same-origin', 'none'].includes(site)) throw forbidden('Origen no permitido');
  const o = req.headers.origin;
  if (o && o !== 'null') { let host; try { host = new URL(o).host; } catch { throw forbidden('Origen no válido'); } if (host !== expectedHost(req)) throw forbidden('Origen no permitido'); }
}

export function requireUser(req) {
  const u = userFromRequest(req); if (!u) throw unauthorized();
  checkCsrf(req); req.user = u; return u;
}
export function requireAdmin(req) { const u = requireUser(req); if (u.role !== 'admin') throw forbidden('Solo administradores'); return u; }

export const publicUser = (u) => ({ id: u.id, username: u.username, email: u.email, display_name: u.display_name, color: u.color, currency: u.currency, theme: u.theme, role: u.role, has_password: !!u.password_hash });

// ---- Política de contraseñas (NIST SP 800-63B): longitud, sin reglas de composición, lista de comunes ----
const COMMON = new Set(['password', 'password1', '123456789', '1234567890', 'qwertyuiop', 'contraseña', 'contrasena', 'abcdefghij', 'iloveyou12', 'letmein123', 'admin12345', 'welcome123', '0123456789', '1q2w3e4r5t', 'qwerty12345', 'passw0rd123', 'contraseña1', 'contrasena1', 'changeme123', 'escote12345']);
export function validatePassword(pw, username = '') {
  if (typeof pw !== 'string' || pw.length < 10) throw bad('La contraseña debe tener al menos 10 caracteres');
  if (pw.length > 128) throw bad('La contraseña es demasiado larga (máximo 128)');
  const low = pw.toLowerCase();
  if (COMMON.has(low) || /^(.)\1+$/.test(pw) || (username && low.includes(username.toLowerCase()) && username.length >= 4)) throw bad('Contraseña demasiado previsible: elige otra');
}
export async function setPassword(userId, pw) { db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(await hashPassword(pw), userId); }
export async function checkPassword(user, pw) {
  const ok = await verifyPassword(String(pw || ''), user.password_hash);
  if (ok && needsRehash(user.password_hash)) await setPassword(user.id, pw);
  return ok;
}

// ---- Limitador de intentos por clave (memoria; complementa @fastify/rate-limit) ----
const attempts = new Map();
export function throttle(key, max = 8, windowMs = 15 * 60e3) {
  const now = Date.now(); const a = (attempts.get(key) || []).filter((t) => now - t < windowMs);
  if (a.length >= max) throw new HttpError(429, 'Demasiados intentos. Espera unos minutos.');
  a.push(now); attempts.set(key, a);
}
export const clearThrottle = (k) => attempts.delete(k);
setInterval(() => { const n = Date.now(); for (const [k, a] of attempts) if (!a.some((t) => n - t < 15 * 60e3)) attempts.delete(k); }, 10 * 60e3).unref();

export function validateUsername(u) { if (!/^[a-zA-Z0-9._-]{3,32}$/.test(u || '')) throw bad('Usuario: 3-32 caracteres (letras, números, . _ -)'); }
export const registrationOpen = () => getSetting('registration_enabled', true);
export const userCount = () => db.prepare('SELECT COUNT(*) n FROM users').get().n;
