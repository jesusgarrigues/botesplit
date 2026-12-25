import { randomInt } from 'node:crypto';
import nodemailer from 'nodemailer';
import { db, getSetting } from '../db/index.js';
import { bad } from '../lib/errors.js';
import { sha256, safeEqual, decryptSecret } from '../lib/crypto.js';
import { throttle } from './auth.js';
import { translatorFor } from '../lib/i18n.js';
import { config } from '../config.js';

const env = process.env;
/** Email settings saved by the administrator win; the environment variables remain as a fallback. */
export function mailConfig() {
  const saved = getSetting('mail_provider', null);
  if (saved?.api_key_enc && saved.from) return { source: 'admin', type: 'resend', ...saved };
  if (env.RESEND_API_KEY && env.MAIL_FROM) return { source: 'env', type: 'resend', from: env.MAIL_FROM };
  return { source: null, type: 'resend', from: '' };
}

export function channelConfig() {
  return {
    email: !!mailConfig().source,
    sms: !!(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM),
    telegram: !!env.TELEGRAM_BOT_TOKEN,
  };
}

/** SMTP always requires TLS with a valid certificate: implicit on 465, STARTTLS on the other ports. */
async function sendSmtp({ host, port, user, from }, pass, to, text) {
  const transport = nodemailer.createTransport({ host, port, secure: port === 465, requireTLS: port !== 465, auth: { user, pass },
    connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 8000, disableFileAccess: true, disableUrlAccess: true });
  try { await transport.sendMail({ from, to, subject: 'BoteSplit', text }); } finally { transport.close(); }
}

export async function send(channel, destination, message) {
  const post = (url, headers, body) => fetch(url, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(8000) });
  const json = { 'content-type': 'application/json' };
  let r;
  if (channel === 'email') {
    const mail = mailConfig();
    const key = mail.api_key_enc ? decryptSecret(mail.api_key_enc) : env.RESEND_API_KEY;
    if (mail.type === 'smtp') return sendSmtp(mail, key, destination, message);
    r = await post('https://api.resend.com/emails', { ...json, authorization: 'Bearer ' + key },
      JSON.stringify({ from: mail.from, to: [destination], subject: 'BoteSplit', text: message }));
  } else if (channel === 'sms') {
    const sid = env.TWILIO_ACCOUNT_SID;
    const authorization = 'Basic ' + Buffer.from(sid + ':' + env.TWILIO_AUTH_TOKEN).toString('base64');
    r = await post('https://api.twilio.com/2010-04-01/Accounts/' + encodeURIComponent(sid) + '/Messages.json',
      { authorization }, new URLSearchParams({ From: env.TWILIO_FROM, To: destination, Body: message }));
  } else {
    r = await post('https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/sendMessage', json,
      JSON.stringify({ chat_id: destination, text: message, disable_web_page_preview: true }));
  }
  await r.body?.cancel();
  if (!r.ok) throw bad('Delivery failed. Check the address and try again.');
}

export async function requestCode(user, channel, chat) {
  const dest = channel === 'email' ? user.email : channel === 'sms' ? user.phone : chat;
  if (!channelConfig()[channel] || !dest || (channel === 'telegram' && !/^[1-9]\d{3,15}$/.test(dest))) throw bad('Invalid request');
  throttle('send|' + user.id, 6);
  throttle('provider|' + channel, 100);
  throttle('dest|' + sha256(dest.toLowerCase()), 3);
  const code = String(randomInt(100000, 1000000));
  const tr = translatorFor(user.locale);
  const msg = tr.t('BoteSplit verification code {code}. Valid for 10 minutes. Do not share it.', { code });
  try { await send(channel, dest, msg); } catch { throw bad('Delivery failed. Check the address and try again.'); }
  const current = db.prepare('SELECT email,phone FROM users WHERE id=?').get(user.id);
  if (!current || (channel === 'email' && current.email !== dest) || (channel === 'sms' && current.phone !== dest)) throw bad('Invalid request');
  db.prepare(`INSERT INTO alert_channels(user_id,channel,destination,digest,expires) VALUES(?,?,?,?,?)
    ON CONFLICT(user_id,channel) DO UPDATE SET destination=excluded.destination,digest=excluded.digest,
    expires=excluded.expires,attempts=0,verified=0,enabled=0`).run(user.id, channel, dest, sha256(code), Date.now() + 600000);
}

export function verifyCode(user, channel, code) {
  const row = db.prepare('SELECT * FROM alert_channels WHERE user_id=? AND channel=?').get(user.id, channel);
  if (!row?.digest || row.expires <= Date.now() || row.attempts >= 5 || !safeEqual(row.digest, sha256(code))) {
    db.prepare('UPDATE alert_channels SET attempts=attempts+1 WHERE user_id=? AND channel=?').run(user.id, channel);
    throw bad('Invalid or expired code');
  }
  db.prepare('UPDATE alert_channels SET verified=1,digest=NULL,expires=NULL WHERE user_id=? AND channel=?').run(user.id, channel);
  if (channel === 'email') db.prepare('UPDATE users SET email_verified=1 WHERE id=?').run(user.id);
  if (channel === 'sms') db.prepare('UPDATE users SET phone_verified=1 WHERE id=?').run(user.id);
}

export function deliverAlerts(uid, locale) {
  const channels = db.prepare('SELECT channel,destination FROM alert_channels WHERE user_id=? AND enabled=1 AND verified=1').all(uid);
  for (const { channel, destination } of channels) {
    if (!channelConfig()[channel]) continue;
    // Keep amounts, names and group details inside the authenticated app.
    const msg = 'BoteSplit · ' + translatorFor(locale).t('Alerts') + ' ' + config.appUrl + '/#/notifications';
    try { throttle('alert|' + channel + uid, 20); } catch { continue; }
    send(channel, destination, msg).catch(() => console.warn('Alert delivery failed', channel));
  }
}
