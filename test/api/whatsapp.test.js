import { start, agent, PW } from '../helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

const app = await start();
const { db } = await import('../../src/db/index.js');
const { senderPhone } = await import('../../src/services/whatsapp.js');
const admin = agent(app), ana = agent(app), luis = agent(app);
const adm = '/api/admin/whatsapp', begin = '/api/me/phone/whatsapp'; let key;
test.before(async () => { for (const [c, username] of [[admin, 'root'], [ana, 'ana'], [luis, 'luis']]) assert.equal((await c.post('/api/register', { username, password: PW })).status, 200); });
test.after(() => app.close());

const hook = (event, k = key) => { const payload = JSON.stringify(event); return app.inject({ method: 'POST', url: '/webhooks/whatsapp', payload, headers: { 'content-type': 'application/json', 'x-webhook-hmac': createHmac('sha512', k).update(payload).digest('hex') } }); };
const msg = (body, extra = {}) => ({ event: 'message', session: 'default', payload: { from: '34612345678@c.us', fromMe: false, body, participant: null, ...extra } });
const text = async (c) => { const r = await c.post(begin); assert.equal(r.status, 200); const u = new URL(r.body.url); assert.equal(u.origin + u.pathname, 'https://wa.me/34600000000'); return u.searchParams.get('text'); };
const me = async (c) => { const { phone, phone_verified } = (await c.get('/api/me')).body; return { phone, phone_verified }; };

test('off by default; only the administrator configures it and the key is shown once', async () => {
  assert.equal((await ana.post(begin)).status, 400); assert.equal((await hook(msg('x'), 'any')).statusCode, 401);
  for (const r of [await ana.get(adm), await ana.put(adm, { number: '+34600000000' }), await ana.del(adm)]) assert.equal(r.status, 403);
  assert.equal((await admin.put(adm, { number: '600' })).status, 400);
  const r = await admin.put(adm, { number: '+34 600 000 000' }); key = r.body.key; assert.ok(key.length >= 32); assert.match(r.body.url, /\/webhooks\/whatsapp$/);
  assert.equal((await admin.put(adm, { number: '+34600000000' })).body.key, undefined);
  assert.deepEqual((await admin.get(adm)).body, { number: '+34600000000' }); assert.ok(!JSON.stringify(db.prepare('SELECT * FROM settings').all()).includes(key));
  assert.equal((await ana.get('/api/config')).body.whatsapp_confirm, true);
});

test('a signed private message with the code verifies the sender’s number, once', async () => {
  const body = await text(ana); assert.match(body, /@ana/);
  assert.equal((await hook(msg(body), 'wrong key')).statusCode, 401);
  assert.equal((await app.inject({ method: 'POST', url: '/webhooks/whatsapp', payload: msg(body) })).statusCode, 401);
  for (const extra of [{ fromMe: true }, { participant: '34699999999@c.us' }, { from: '123-456@g.us' }, { from: 'status@broadcast' }, { from: '181818181818@lid' }]) assert.equal((await hook(msg(body, extra))).statusCode, 200);
  await hook({ ...msg(body), event: 'message.any' }); await hook(msg('hello AAAA-BBBB'));
  assert.deepEqual(await me(ana), { phone: null, phone_verified: false });
  assert.equal((await hook(msg(body))).statusCode, 200);
  assert.deepEqual(await me(ana), { phone: '+34612345678', phone_verified: true }); assert.equal((await me(luis)).phone_verified, false);
  await hook(msg(body, { from: '34677777777@c.us' })); assert.equal((await me(ana)).phone, '+34612345678'); // single use
  await ana.patch('/api/me', { phone: '+34611111111' }); assert.equal((await me(ana)).phone_verified, false); // a typed number is not verified
});

test('a new code replaces the old one, codes expire and hidden numbers are resolved', async () => {
  const first = await text(luis), second = await text(luis);
  await hook(msg(first)); assert.equal((await me(luis)).phone_verified, false);
  db.prepare('UPDATE phone_challenges SET created=created-600001').run(); await hook(msg(second)); assert.equal((await me(luis)).phone_verified, false);
  await hook(msg(await text(luis), { from: '181818181818@lid', _data: { Info: { SenderAlt: '34622222222:56@s.whatsapp.net', IsGroup: false } } }));
  assert.deepEqual(await me(luis), { phone: '+34622222222', phone_verified: true });
  assert.equal(senderPhone({ from: '1@lid', _data: { key: { remoteJidAlt: '34633333333@s.whatsapp.net' } } }), '+34633333333'); assert.equal(senderPhone({ from: '1@lid' }), null);
});

test('removing it stops the webhook and a new key is generated next time', async () => {
  await admin.del(adm); assert.equal((await hook(msg('x'))).statusCode, 401); assert.equal((await ana.post(begin)).status, 400);
  const next = (await admin.put(adm, { number: '+34600000000' })).body.key; assert.ok(next && next !== key);
});
