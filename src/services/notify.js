import * as webpush from 'web-push';
import { db, getSetting, setSetting } from '../db/index.js';
import { config } from '../config.js';

/** Tipos de aviso. `gated`: solo existen para los usuarios si el administrador los habilita. */
export const NOTIF_TYPES = {
  expense_added: { label: 'Nuevo gasto en un grupo', gated: false },
  expense_changed: { label: 'Gasto modificado o eliminado', gated: false },
  settlement: { label: 'Pagos entre miembros', gated: false },
  pool_move: { label: 'Movimientos del fondo común', gated: false },
  member_joined: { label: 'Alguien se une a un grupo', gated: false },
  debt_reminder: { label: 'Recordatorio semanal de deudas pendientes', gated: true },
  weekly_summary: { label: 'Resumen semanal de tus grupos', gated: true },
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

/** Anti-SSRF: el endpoint push lo aporta el cliente, así que solo se aceptan servicios push conocidos por HTTPS. */
export function isAllowedPushEndpoint(endpoint) {
  let u; try { u = new URL(endpoint); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return false;
  return config.pushHosts.some((h) => (h.startsWith('.') ? u.hostname.endsWith(h) : u.hostname === h));
}

export async function notify(userIds, type, title, body = '', url = '/') {
  if (!enabledTypes()[type]) return;
  vapidKeys();
  for (const uid of [...new Set(userIds)].filter(Boolean)) {
    const pref = db.prepare('SELECT inapp,push FROM notif_prefs WHERE user_id=? AND type=?').get(uid, type) || { inapp: 1, push: 1 };
    if (pref.inapp) db.prepare('INSERT INTO notifications(user_id,type,title,body,url) VALUES(?,?,?,?,?)').run(uid, type, title, body, url);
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
