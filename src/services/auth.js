import { db, getSetting } from '../db/index.js';
import { config, isSecureDeployment } from '../config.js';
import { rand, sha256, hashPassword, verifyPassword, needsRehash } from '../lib/crypto.js';
import { HttpError, bad, unauthorized, forbidden } from '../lib/errors.js';

const names = ['__Host-botesplit', 'botesplit'];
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
/** Layered CSRF defence: custom header + Sec-Fetch-Site + Origin consistent with the host. */
function checkCsrf(req) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
  if (req.headers['x-requested-with'] !== 'botesplit') throw forbidden('Security header missing');
  const site = req.headers['sec-fetch-site'];
  if (site && !['same-origin', 'none'].includes(site)) throw forbidden('Origin not allowed');
  const o = req.headers.origin;
  if (o && o !== 'null') { let host; try { host = new URL(o).host; } catch { throw forbidden('Invalid origin'); } if (host !== expectedHost(req)) throw forbidden('Origin not allowed'); }
}

export function requireUser(req) {
  const u = userFromRequest(req); if (!u) throw unauthorized();
  checkCsrf(req); req.user = u; return u;
}
export function requireAdmin(req) { const u = requireUser(req); if (u.role !== 'admin') throw forbidden('Administrators only'); return u; }

export const publicUser = (u) => ({ id: u.id, username: u.username, email: u.email, phone: u.phone, email_verified: !!u.email_verified, phone_verified: !!u.phone_verified, display_name: u.display_name, color: u.color, currency: u.currency, theme: u.theme, locale_pref: u.locale_pref, locale: u.locale, role: u.role, has_password: !!u.password_hash });

// ---- Password policy (NIST SP 800-63B): length, no composition rules, common-password list ----
const COMMON = new Set(['password', 'password1', '123456789', '1234567890', 'qwertyuiop', 'contraseña', 'contrasena', 'abcdefghij', 'iloveyou12', 'letmein123', 'admin12345', 'welcome123', '0123456789', '1q2w3e4r5t', 'qwerty12345', 'passw0rd123', 'contraseña1', 'contrasena1', 'changeme123', 'botesplit12345']);
export function validatePassword(pw, username = '') {
  if (typeof pw !== 'string' || pw.length < 10) throw bad('The password must be at least 10 characters long');
  if (pw.length > 128) throw bad('The password is too long (maximum 128)');
  const low = pw.toLowerCase();
  if (COMMON.has(low) || /^(.)\1+$/.test(pw) || (username && low.includes(username.toLowerCase()) && username.length >= 4)) throw bad('That password is too predictable: choose another');
}
export async function setPassword(userId, pw) { db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(await hashPassword(pw), userId); }
export async function checkPassword(user, pw) {
  const ok = await verifyPassword(String(pw || ''), user.password_hash);
  if (!ok) return false;
  if (needsRehash(user.password_hash)) {
    const next = await hashPassword(pw);
    if (!db.prepare('UPDATE users SET password_hash=? WHERE id=? AND password_hash=? AND disabled=0').run(next, user.id, user.password_hash).changes) return false;
    user.password_hash = next;
  }
  return !!db.prepare('SELECT 1 FROM users WHERE id=? AND password_hash=? AND disabled=0').get(user.id, user.password_hash);
}

// ---- Per-key attempt limiter (in SQLite; complements @fastify/rate-limit) ----
// One row per attempt, holding the moment it stops counting, so every key carries its own window.
// It lives in the database and not in memory: restarting the process used to clear every counter,
// which gave anyone who could crash or wait out a deploy a fresh budget of attempts.
const takeSlot = db.prepare(`INSERT INTO rate_limits(key, expires) SELECT ?, ?
  WHERE (SELECT COUNT(*) FROM rate_limits WHERE key=? AND expires>?) < ?`);
const dropKey = db.prepare('DELETE FROM rate_limits WHERE key=?');
const dropExpired = db.prepare('DELETE FROM rate_limits WHERE expires<=?');
const SWEEP_MS = 5 * 60e3;
let sweptAt = 0;

export function throttle(key, max = 8, windowMs = 15 * 60e3) {
  const now = Date.now();
  if (now - sweptAt >= SWEEP_MS) { sweptAt = now; dropExpired.run(now); }
  // Counting and inserting in one statement, so two requests at once cannot both take the last slot.
  // A key over its limit inserts nothing, so a flood of attempts cannot grow the table past `max` rows.
  if (!takeSlot.run(key, now + windowMs, key, now, max).changes) throw new HttpError(429, 'Too many attempts. Wait a few minutes.');
}
export const clearThrottle = (k) => { dropKey.run(k); };

export function validateUsername(u) { if (!/^[a-zA-Z0-9._-]{3,32}$/.test(u || '')) throw bad('Username: 3-32 characters (letters, digits, . _ -)'); }
export const registrationOpen = () => getSetting('registration_enabled', true);
export const userCount = () => db.prepare('SELECT COUNT(*) n FROM users').get().n;
