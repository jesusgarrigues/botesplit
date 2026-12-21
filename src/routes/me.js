import { channelConfig, requestCode, verifyCode } from '../services/channels.js';
import { db, getSetting } from '../db/index.js';
import { rand, sha256 } from '../lib/crypto.js';
import { bad } from '../lib/errors.js';
import { parse, z, text } from '../lib/validate.js';
import { requireUser } from '../services/auth.js';
import { enabledTypes, NOTIF_TYPES, vapidKeys, isAllowedPushEndpoint } from '../services/notify.js';
import { audit } from '../services/audit.js';
import { origin } from './passkeys.js';

export default async function meRoutes(app) {
  const channelId = z.enum(['email', 'sms', 'telegram']);
  app.get('/api/me/channels', async (req) => {
    const u = requireUser(req);
    return { available: channelConfig(), bot: process.env.TELEGRAM_BOT_NAME || '',
      items: db.prepare('SELECT channel,verified,enabled,expires FROM alert_channels WHERE user_id=?').all(u.id) };
  });
  app.post('/api/me/channels/request', { config: { rateLimit: { max: 8, timeWindow: '15 minutes' } } }, async (req) => {
    const u = requireUser(req);
    const { channel, chat } = parse(z.object({ channel: channelId, chat: z.string().max(16).optional() }), req.body);
    await requestCode(u, channel, chat);
    return { ok: true };
  });
  app.post('/api/me/channels/verify', async (req) => {
    const u = requireUser(req);
    const { channel, code } = parse(z.object({ channel: channelId, code: z.string().max(10) }), req.body);
    verifyCode(u, channel, code);
    return { ok: true };
  });
  app.put('/api/me/channels', async (req) => {
    const u = requireUser(req);
    const { channel, enabled } = parse(z.object({ channel: channelId, enabled: z.boolean() }), req.body);
    if (!db.prepare('UPDATE alert_channels SET enabled=? WHERE user_id=? AND channel=? AND verified=1').run(+enabled, u.id, channel).changes) throw bad('Invalid request');
    return { ok: true };
  });
  app.delete('/api/me/channels/telegram', async (req) => {
    db.prepare("DELETE FROM alert_channels WHERE user_id=? AND channel='telegram'").run(requireUser(req).id);
    return { ok: true };
  });

  // Alerts: users only see (and configure) the types the administrator has enabled.
  app.get('/api/me/notifications', async (req) => {
    const u = requireUser(req); const en = enabledTypes();
    const prefs = Object.fromEntries(db.prepare('SELECT * FROM notif_prefs WHERE user_id=?').all(u.id).map((p) => [p.type, p]));
    return Object.entries(NOTIF_TYPES).filter(([k]) => en[k]).map(([k, v]) => ({ type: k, label: v.label, inapp: prefs[k] ? !!prefs[k].inapp : true, push: prefs[k] ? !!prefs[k].push : true }));
  });
  app.put('/api/me/notifications', async (req) => {
    const u = requireUser(req); const en = enabledTypes();
    const list = parse(z.array(z.object({ type: z.string(), inapp: z.boolean(), push: z.boolean() })).max(20), req.body);
    for (const p of list) if (NOTIF_TYPES[p.type] && en[p.type]) db.prepare('INSERT INTO notif_prefs(user_id,type,inapp,push) VALUES(?,?,?,?) ON CONFLICT(user_id,type) DO UPDATE SET inapp=excluded.inapp,push=excluded.push').run(u.id, p.type, p.inapp ? 1 : 0, p.push ? 1 : 0);
    return { ok: true };
  });
  app.get('/api/push/key', async (req) => { requireUser(req); return { key: vapidKeys().publicKey, enabled: getSetting('push_enabled', true) }; });
  app.post('/api/push/subscribe', async (req) => {
    const u = requireUser(req);
    const s = parse(z.object({ endpoint: z.string().url().max(600), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) }), req.body);
    if (!isAllowedPushEndpoint(s.endpoint)) throw bad('Notification service not allowed');
    if (db.prepare('SELECT COUNT(*) n FROM push_subs WHERE user_id=?').get(u.id).n >= 20) throw bad('Too many devices');
    db.prepare('INSERT INTO push_subs(endpoint,user_id,p256dh,auth) VALUES(?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id,p256dh=excluded.p256dh,auth=excluded.auth').run(s.endpoint, u.id, s.keys.p256dh, s.keys.auth);
    return { ok: true };
  });
  app.post('/api/push/unsubscribe', async (req) => { const u = requireUser(req); db.prepare('DELETE FROM push_subs WHERE endpoint=? AND user_id=?').run(String(req.body?.endpoint), u.id); return { ok: true }; });
  app.get('/api/notifications', async (req) => {
    const u = requireUser(req);
    return { unread: db.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read=0').get(u.id).n, items: db.prepare('SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 50').all(u.id) };
  });
  app.post('/api/notifications/read', async (req) => { db.prepare('UPDATE notifications SET read=1 WHERE user_id=?').run(requireUser(req).id); return { ok: true }; });

  // Personal MCP tokens (read-only by default, expiring)
  app.get('/api/tokens', async (req) => db.prepare('SELECT id,name,last_used,created_at,expires_at,scope FROM api_tokens WHERE user_id=? ORDER BY id DESC').all(requireUser(req).id));
  app.post('/api/tokens', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const u = requireUser(req); const b = parse(z.object({ name: text(60).default('MCP'), days: z.number().int().min(1).max(365).default(90), scope: z.enum(['read', 'read_drafts']).default('read') }), req.body);
    if (db.prepare('SELECT COUNT(*) n FROM api_tokens WHERE user_id=?').get(u.id).n >= 20) throw bad('Too many tokens');
    const token = `bs_${rand(32)}`;
    db.prepare('INSERT INTO api_tokens(user_id,name,token_hash,expires_at,scope) VALUES(?,?,?,?,?)').run(u.id, b.name || 'MCP', sha256(token), Date.now() + b.days * 864e5, b.scope);
    audit('token.create', { req, user: u, detail: `${b.name} (${b.scope})` });
    return { token, mcp_url: `${origin(req)}/mcp`, expires_in_days: b.days, scope: b.scope }; // the token is only shown once
  });
  app.delete('/api/tokens/:id', async (req) => { const u = requireUser(req); db.prepare('DELETE FROM api_tokens WHERE id=? AND user_id=?').run(Number(req.params.id), u.id); audit('token.revoke', { req, user: u }); return { ok: true }; });
}
