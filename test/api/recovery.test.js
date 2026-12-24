import { start, agent, PW } from '../helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';

process.env.RESEND_API_KEY = 'mock';
process.env.MAIL_FROM = 'test@example.org';
const app = await start();
const { db } = await import('../../src/db/index.js');
const messages = [];
test.before(ctx => {
  ctx.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(url, 'https://api.resend.com/emails');
    messages.push(JSON.parse(opts.body));
    return { ok: true };
  });
});
test.after(() => app.close());

const password = 'a-new-password-for-testing-123';
const request = async (client, username) => {
  const r = await client.post('/api/password/request', { username });
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.body), ['challenge']);
  assert.equal(r.body.challenge.length, 43);
  await tick();
  return r.body.challenge;
};
const code = () => messages.at(-1).text.match(/\d{6}/)[0];
const reset = (client, challenge, otp, pw = password) => client.post('/api/password/reset', { challenge, code: otp, password: pw });
async function register(username) {
  const client = agent(app);
  await client.post('/api/register', { username, password: PW, email: username + '@example.org' });
  return client;
}

test('recovery requires verified email and revokes sessions and outstanding codes atomically', async () => {
  const owner = await register('testowner'), guest = agent(app);
  await request(guest, 'nobody');
  await request(guest, 'testowner');
  assert.equal(messages.length, 0);
  await owner.post('/api/me/channels/request', { channel: 'email' });
  assert.equal((await owner.post('/api/me/channels/verify', { channel: 'email', code: code() })).status, 200);
  const a = await request(guest, 'testowner'), first = code();
  const b = await request(guest, 'testowner'), second = code();
  assert.deepEqual(messages.at(-1).to, ['testowner@example.org']);
  assert.equal((await reset(guest, a, first, 'short')).status, 400);
  const results = await Promise.all([reset(guest, a, first), reset(guest, a, first)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 400]);
  assert.equal((await reset(guest, b, second)).status, 400);
  assert.equal((await owner.get('/api/me')).status, 401);
  assert.equal((await guest.get('/api/me')).status, 401);
  assert.equal((await guest.post('/api/login', { username: 'testowner', password: PW })).status, 401);
  assert.equal((await guest.post('/api/login', { username: 'testowner', password })).status, 200);
});

test('five incorrect attempts, expiration, delivery limit and contact changes invalidate reset', async () => {
  const guest = agent(app);
  await register('testlimit');
  db.prepare("UPDATE users SET email_verified=1 WHERE username='testlimit'").run();
  const a = await request(guest, 'testlimit'), first = code();
  for (let i = 0; i < 5; i++) assert.equal((await reset(guest, a, '000000')).status, 400);
  assert.equal((await reset(guest, a, first)).status, 400);
  const b = await request(guest, 'testlimit');
  db.prepare('UPDATE password_recovery SET created=created-610000').run();
  assert.equal((await reset(guest, b, code())).status, 400);
  const c = await request(guest, 'testlimit');
  const sent = messages.length;
  await request(guest, 'testlimit');
  assert.equal(messages.length, sent);
  db.prepare("UPDATE users SET email='other@example.org' WHERE username='testlimit'").run();
  assert.equal((await reset(guest, c, code())).status, 400);
});
