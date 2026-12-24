import { deliverAlerts } from './channels.js';
import * as webpush from 'web-push';
import { db, getSetting, setSetting } from '../db/index.js';
import { config } from '../config.js';
import { N_, translatorFor } from '../lib/i18n.js';

/** Notification types. `gated`: they only exist for users if the administrator enables them. */
export const NOTIF_TYPES = {
  expense_added: { label: N_('New expense in a group'), gated: false },
  expense_changed: { label: N_('Expense edited or deleted'), gated: false },
  settlement: { label: N_('Payments between members'), gated: false },
  pool_move: { label: N_('Common fund movements'), gated: false },
  member_joined: { label: N_('Someone joins a group'), gated: false },
  draft_created: { label: N_('An assistant proposed an expense draft'), gated: false },
  collection_reminder: { label: N_('Weekly reminder of money owed to you'), gated: true },
  debt_reminder: { label: N_('Weekly reminder of pending debts'), gated: true },
  weekly_summary: { label: N_('Weekly summary of your groups'), gated: true },
};
export function enabledTypes() {
  const cfg = getSetting('notif_enabled', {});
  return Object.fromEntries(Object.entries(NOTIF_TYPES).map(([k, v]) => [k, k in cfg ? !!cfg[k] : !v.gated]));
}

let vapid = null;
export function vapidKeys() {
  if (vapid) return vapid;
  vapid = getSetting('vapid');
  if (!vapid) { vapid = webpush.generateVAPIDKeys(); setSetting('vapid', vapid); }
  webpush.setVapidDetails(config.vapidSubject, vapid.publicKey, vapid.privateKey);
  return vapid;
}

/** Anti-SSRF: the push endpoint is client-supplied, so only known push services over HTTPS are accepted. */
export function isAllowedPushEndpoint(endpoint) {
  let u; try { u = new URL(endpoint); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return false;
  return config.pushHosts.some((h) => (h.startsWith('.') ? u.hostname.endsWith(h) : u.hostname === h));
}

/**
 * Sends a notification to each recipient IN THEIR OWN LANGUAGE.
 * `build(tr)` receives that recipient's translator ({ t, tp, locale }) and returns { title, body, url }.
 */
export async function notify(userIds, type, build) {
  if (!enabledTypes()[type]) return;
  vapidKeys();
  for (const uid of [...new Set(userIds)].filter(Boolean)) {
    const pref = db.prepare('SELECT inapp,push FROM notif_prefs WHERE user_id=? AND type=?').get(uid, type) || { inapp: 1, push: 1 };
    const loc = db.prepare('SELECT locale FROM users WHERE id=?').get(uid)?.locale;
    const { title, body = '', url = '/' } = build(translatorFor(loc));
    if (pref.inapp) db.prepare('INSERT INTO notifications(user_id,type,title,body,url) VALUES(?,?,?,?,?)').run(uid, type, title, body, url);
    if (pref.inapp) deliverAlerts(uid, loc);
    if (pref.push && getSetting('push_enabled', true)) {
      for (const s of db.prepare('SELECT * FROM push_subs WHERE user_id=?').all(uid)) {
        if (!isAllowedPushEndpoint(s.endpoint)) continue;
        webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title, body, url }), { TTL: 3600 })
          .catch((e) => { if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_subs WHERE endpoint=?').run(s.endpoint); });
      }
    }
  }
}
export const groupUsers = (groupId, exceptUserId) => db.prepare('SELECT user_id FROM members WHERE group_id=? AND user_id IS NOT NULL AND user_id<>?').all(groupId, exceptUserId ?? -1).map((r) => r.user_id);
