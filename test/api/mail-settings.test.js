import { start, agent, PW } from '../helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

delete process.env.RESEND_API_KEY; delete process.env.MAIL_FROM;
const app = await start();
const { db } = await import('../../src/db/index.js');
const admin = agent(app), ana = agent(app);
const url = '/api/admin/mail', from = 'BoteSplit <bote@example.org>';
const sent = []; let ok = true;
test.before(async (ctx) => {
  ctx.mock.method(globalThis, 'fetch', async (target, opts) => { sent.push({ target, key: opts.headers.authorization, ...JSON.parse(opts.body) }); return new Response('{}', { status: ok ? 200 : 401 }); });
  await admin.post('/api/register', { username: 'root', password: PW });
  await admin.put('/api/admin/settings', { registration_enabled: true });
  assert.equal((await ana.post('/api/register', { username: 'ana', password: PW, email: 'ana@example.org' })).status, 200);
});
test.after(() => app.close());
const emailOn = async () => (await ana.get('/api/config')).body.channels.email;

test('only administrators can see, change or test email settings', async () => {
  for (const r of [await ana.get(url), await ana.put(url, { from, api_key: 'x' }), await ana.del(url), await ana.post(`${url}/test`)]) assert.equal(r.status, 403);
});

test('the key is encrypted, never returned and kept when left empty', async () => {
  assert.equal(await emailOn(), false);
  assert.equal((await admin.post(`${url}/test`)).status, 400);
  assert.equal((await admin.put(url, { from })).status, 400); // no key yet
  for (const wrong of ['nope', 'A <nope>', 'a@example.org\r\nBcc: b@example.org', '']) assert.equal((await admin.put(url, { from: wrong, api_key: 're_secret_1' })).status, 400);
  const saved = await admin.put(url, { from, api_key: 're_secret_1' });
  assert.deepEqual(saved.body, { source: 'admin', from });
  assert.equal(await emailOn(), true);
  assert.equal((await admin.put(url, { from: 'other@example.org' })).status, 200);
  assert.ok(!(await admin.get(url)).text.includes('re_secret'));
  assert.ok(!(await admin.get('/api/admin/audit')).text.includes('re_secret'));
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM settings').all()).includes('re_secret'));
});

test('the test message goes to the administrator’s own address and reports failures', async () => {
  assert.equal((await admin.post(`${url}/test`)).status, 400); // no address in the profile
  assert.equal((await admin.patch('/api/me', { email: 'root@example.org', current: PW })).status, 200);
  assert.deepEqual((await admin.post(`${url}/test`, { to: 'ana@example.org' })).body, { email: 'root@example.org' });
  assert.deepEqual(sent.at(-1).to, ['root@example.org']);
  assert.equal(sent.at(-1).key, 'Bearer re_secret_1');
  assert.equal(sent.at(-1).from, 'other@example.org');
  ok = false; assert.equal((await admin.post(`${url}/test`)).status, 400); ok = true;
});

test('saved settings win over the environment, and removing them falls back to it', async () => {
  Object.assign(process.env, { RESEND_API_KEY: 'env-key', MAIL_FROM: 'env@example.org' });
  assert.equal((await admin.get(url)).body.source, 'admin');
  assert.deepEqual((await admin.del(url)).body, { source: 'env', from: 'env@example.org' });
  await admin.post(`${url}/test`); assert.equal(sent.at(-1).key, 'Bearer env-key');
  delete process.env.RESEND_API_KEY; assert.equal(await emailOn(), false);
});

test('a backup includes the installation key when an email key is stored', async () => {
  await admin.put(url, { from, api_key: 're_secret_2' });
  const { backup, verify } = await import('../../src/backup.js');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'botesplit-mail-')); const target = path.join(base, 'copy');
  try { backup(process.env.DATA_DIR, target); assert.ok(fs.existsSync(path.join(target, 'secret.key'))); verify(target); fs.rmSync(path.join(target, 'secret.key')); assert.throws(() => verify(target)); } finally { fs.rmSync(base, { recursive: true, force: true }); }
});
