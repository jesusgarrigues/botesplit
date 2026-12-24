import { randomInt } from 'node:crypto';
import { db, tx, getSetting } from '../db/index.js';
import { hashPassword, rand, sha256, safeEqual } from '../lib/crypto.js';
import { bad } from '../lib/errors.js';
import { translatorFor } from '../lib/i18n.js';
import { channelConfig, send } from './channels.js';
import { validatePassword, throttle, clearThrottle } from './auth.js';
import { audit } from './audit.js';

const enabled = () => channelConfig().email && getSetting('password_login_enabled', true);
const invalid = () => bad('Invalid or expired code');
const lifetime = 10 * 60000;

export function requestReset(username, ip) {
  throttle('recovery|' + ip, 8);
  const challenge = rand();
  // Return the same random challenge before doing account-specific work or contacting mail.
  setImmediate(() => issue(username, challenge).catch(() => console.warn('Password recovery delivery failed')));
  return { challenge };
}

async function issue(username, challenge) {
  if (!enabled()) return;
  const code = String(randomInt(100000, 1000000));
  const now = Date.now();
  const user = tx(() => {
    db.prepare('DELETE FROM password_recovery WHERE created<=?').run(now - 15 * 60000);
    const u = db.prepare('SELECT id,email,locale FROM users WHERE username=? AND email_verified=1 AND disabled=0 AND password_hash IS NOT NULL').get(username);
    if (!u?.email) return;
    if (db.prepare('SELECT COUNT(*) AS n FROM password_recovery WHERE user_id=?').get(u.id).n >= 3) return;
    db.prepare('INSERT INTO password_recovery(challenge,user_id,digest,created) VALUES(?,?,?,?)')
      .run(sha256(challenge), u.id, sha256(challenge + ':' + code), now);
    return u;
  });
  if (!user) return;
  const { t } = translatorFor(user.locale);
  await send('email', user.email, t('Change password') + '\n' +
    t('BoteSplit verification code {code}. Valid for 10 minutes. Do not share it.', { code }));
}

export async function completeReset(req, { challenge, code, password }) {
  const key = sha256(challenge);
  const row = db.prepare(`SELECT r.*,u.username FROM password_recovery r JOIN users u ON u.id=r.user_id
    WHERE challenge=? AND attempts<5 AND created>? AND u.disabled=0 AND u.email_verified=1`).get(key, Date.now() - lifetime);
  if (!enabled() || !row) throw invalid();
  if (!safeEqual(row.digest, sha256(challenge + ':' + code))) {
    db.prepare('UPDATE password_recovery SET attempts=attempts+1 WHERE challenge=?').run(key);
    throw invalid();
  }
  validatePassword(password, row.username);
  const hash = await hashPassword(password);
  tx(() => {
    // A concurrent reset, password change or email change invalidates this challenge.
    if (!enabled() || !db.prepare('DELETE FROM password_recovery WHERE challenge=? AND attempts<5 AND created>?').run(key, Date.now() - lifetime).changes) throw invalid();
    db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hash, row.user_id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(row.user_id);
    audit('password.reset', { req, user: { id: row.user_id, username: row.username } });
  });
  clearThrottle('login|' + req.ip + '|' + row.username.toLowerCase());
  return { ok: true };
}
