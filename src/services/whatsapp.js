import { createHmac, randomInt } from 'node:crypto';
import { db, tx, getSetting } from '../db/index.js';
import { sha256, safeEqual, decryptSecret } from '../lib/crypto.js';
import { bad } from '../lib/errors.js';
import { translatorFor } from '../lib/i18n.js';
import { throttle } from './auth.js';
import { audit } from './audit.js';

/**
 * Phone confirmation by an INBOUND WhatsApp message: the person sends a one-time code from their own WhatsApp and a
 * WAHA server reports the sender's number through a signed webhook. BoteSplit never writes to anybody and holds no WAHA key.
 * Everything else that arrives is discarded without being stored or logged.
 */
export const whatsappConfig = () => getSetting('whatsapp_confirm', null);
const LIFETIME = 10 * 60000;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0 or 1
const CODE = /(?<![A-Z0-9])([A-HJ-NP-Z2-9]{4})-([A-HJ-NP-Z2-9]{4})(?![A-Z0-9])/;

export function startConfirmation(user) {
  const cfg = whatsappConfig(); if (!cfg) throw bad('Provider not configured');
  throttle(`wa-start|${user.id}`, 10);
  const raw = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  const code = `${raw.slice(0, 4)}-${raw.slice(4)}`;
  db.prepare('DELETE FROM phone_challenges WHERE created<=?').run(Date.now() - LIFETIME);
  db.prepare('INSERT INTO phone_challenges(user_id,digest,created) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET digest=excluded.digest,created=excluded.created').run(user.id, sha256(code), Date.now());
  // The username is in the text so that nobody is tricked into confirming someone else's account.
  const text = translatorFor(user.locale).t('Confirm my phone for @{username} in BoteSplit. Code: {code}', { username: user.username, code });
  return { url: `https://wa.me/${cfg.number.slice(1)}?text=${encodeURIComponent(text)}` };
}

export function validSignature(body, signature) {
  const cfg = whatsappConfig(); if (!cfg || typeof signature !== 'string') return false;
  return safeEqual(createHmac('sha512', decryptSecret(cfg.api_key_enc)).update(body).digest('hex'), signature.toLowerCase());
}

/** Phone number of the sender. WhatsApp may hide it behind an internal «@lid» id; each WAHA engine exposes the number in its own field. */
export function senderPhone(p) {
  const candidates = [p.from, p._data?.Info?.SenderAlt, p._data?.key?.remoteJidAlt, p._data?.key?.senderPn];
  for (const c of candidates) { const m = /^([1-9]\d{6,14})(?::\d+)?@(?:c\.us|s\.whatsapp\.net)$/.exec(String(c ?? '')); if (m) return `+${m[1]}`; }
  return null;
}

export function receive(event) {
  const p = event?.payload;
  if (event?.event !== 'message' || !p || p.fromMe !== false || typeof p.body !== 'string' || p.body.length > 500) return false;
  if (p.participant || p._data?.Info?.IsGroup || !/@(c\.us|lid|s\.whatsapp\.net)$/.test(String(p.from))) return false; // private chats only
  const m = CODE.exec(p.body.toUpperCase()); if (!m) return false;
  const phone = senderPhone(p); if (!phone) return false;
  try { throttle(`wa-code|${phone}`, 10); } catch { return false; }
  return tx(() => {
    const row = db.prepare('DELETE FROM phone_challenges WHERE digest=? AND created>? RETURNING user_id').get(sha256(`${m[1]}-${m[2]}`), Date.now() - LIFETIME);
    const user = row && db.prepare('SELECT * FROM users WHERE id=? AND disabled=0').get(row.user_id);
    if (!user) return false;
    db.prepare('UPDATE users SET phone=? WHERE id=?').run(phone, user.id); // the trigger clears the flag when the number changes
    db.prepare('UPDATE users SET phone_verified=1 WHERE id=?').run(user.id);
    audit('phone.verify', { user, detail: 'whatsapp' });
    return true;
  });
}
