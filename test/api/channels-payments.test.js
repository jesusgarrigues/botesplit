import { start, agent, PW, op, expense } from '../helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeBalances } from '../../shared/finance.js';

const app = await start();
test.after(() => app.close());
const ana = agent(app), luis = agent(app), marta = agent(app);
const date = '2026-04-04';

test.before(async () => {
  for (const [client, username] of [[ana, 'ana'], [luis, 'luis'], [marta, 'marta']]) {
    const r = await client.post('/api/register', { username, password: PW, email: username + '@example.org', phone: '+34 612 345 678' });
    assert.equal(r.status, 200);
    assert.equal(r.body.phone, '+34612345678');
    assert.equal(r.body.email_verified, false);
  }
});

test('verification is single-use, destination-bound and independent of alert consent', async (ctx) => {
  Object.assign(process.env, { RESEND_API_KEY: 'test', MAIL_FROM: 'test@example.org', TELEGRAM_BOT_TOKEN: 'test', TWILIO_ACCOUNT_SID: 'test', TWILIO_AUTH_TOKEN: 'test', TWILIO_FROM: '+15555550101' });
  const messages = [];
  ctx.mock.method(globalThis, 'fetch', async (url, opts) => {
    messages.push(new URL(url).hostname === 'api.twilio.com' ? opts.body.get('Body') : JSON.parse(opts.body).text);
    return new Response('{}');
  });
  const path = '/api/me/channels';
  assert.equal((await ana.patch('/api/me', { phone: 'no' })).status, 400);
  assert.equal((await ana.post(path + '/request', { channel: 'telegram', chat: '-12345' })).status, 400);
  for (const channel of ['email', 'sms', 'telegram']) {
    assert.equal((await ana.put(path, { channel, enabled: true })).status, 400);
    assert.equal((await ana.post(path + '/request', { channel, chat: '12345678' })).status, 200);
    const code = messages.at(-1).match(/\d{6}/)[0];
    assert.equal((await luis.post(path + '/verify', { channel, code })).status, 400);
    assert.equal((await ana.post(path + '/verify', { channel, code })).status, 200);
    assert.equal((await ana.post(path + '/verify', { channel, code })).status, 400);
    assert.equal((await ana.put(path, { channel, enabled: true })).status, 200);
  }
  const { notify } = await import('../../src/services/notify.js');
  const user = (await ana.get('/api/me')).body;
  assert.equal(user.email_verified, true);
  await notify([user.id], 'settlement', () => ({ title: 'Private group', body: 'Private amount' }));
  assert.equal(messages.length, 6);
  for (const msg of messages.slice(3)) assert.doesNotMatch(msg, /Private/);
  assert.equal((await ana.patch('/api/me', { email: 'changed@example.org' })).status, 403);
  assert.equal((await ana.patch('/api/me', { email: 'changed@example.org', phone: '', current: PW })).body.email_verified, false);
  await ana.del(path + '/telegram');
  assert.deepEqual((await ana.get(path)).body.items, []);
});

test('partial forgiveness, advances and gifts are authorized, bounded, and do not inflate spending', async () => {
  const g = (await marta.post('/api/groups', { name: 'Weekend', pool_enabled: false })).body.id;
  const data = async (client) => (await client.get('/api/groups/' + g + '/data')).body;
  const { group, me: creditor } = await data(marta);
  for (const client of [ana, luis]) await client.post('/api/join/' + group.invite_code, {});
  const payer = (await data(ana)).me, debtor = (await data(luis)).me;
  const sync = async (client, operation) => (await client.post('/api/sync', { ops: [operation] })).body.results[0];
  const charge = expense({ amount: 3000, paid_by: creditor, parts: [{ member_id: debtor, value: 1 }] });
  assert.equal((await sync(marta, op('expense.create', { group_id: g, payload: charge }))).status, 'ok');
  const action = (kind, amount) => op('settlement.create', { group_id: g, payload: { kind, date, amount,
    from_member: kind === 'advance' ? payer : debtor, to_member: creditor, covered_member: debtor } });
  assert.equal((await sync(luis, action('forgive', 100))).http, 403);
  assert.equal((await sync(marta, action('forgive', 3001))).http, 400);
  const partial = action('forgive', 500);
  const waiver = await sync(marta, partial);
  assert.equal(waiver.status, 'ok');
  assert.deepEqual(await sync(marta, partial), waiver);
  assert.equal((await sync(ana, op('settlement.delete', { target_id: waiver.id }))).http, 403);
  assert.equal((await sync(ana, action('gift', 500))).status, 'ok');
  assert.equal((await sync(ana, action('advance', 1000))).status, 'ok');
  assert.equal((await sync(marta, action('forgive', 1001))).http, 400);
  assert.equal((await sync(marta, action('forgive', 1000))).status, 'ok');
  const d = await data(marta);
  const b = computeBalances(d);
  assert.equal(b.totalSpent, 3000);
  assert.deepEqual(b.suggestions.map((s) => [s.from, s.to, s.amount]), [[debtor, payer, 1000]]);
  assert.equal(b.members.find((m) => m.id === creditor).received, 1500);
  assert.equal(b.members.find((m) => m.id === payer).sent, 1500);
  assert.equal(d.settlements.filter((s) => s.kind === 'forgive').every((s) => !s.parts.length), true);
  assert.equal((await sync(ana, action('gift', 10))).http, 400);
  const confirm = (client, id) => client.post('/api/groups/' + g + '/payments/' + id + '/confirm', {});
  const gift = d.settlements.find(s => s.kind === 'gift');
  assert.equal((await confirm(ana, gift.id)).status, 403);
  assert.equal((await confirm(marta, waiver.id)).status, 403);
  assert.equal((await confirm(marta, gift.id)).status, 200);
  const current = async () => (await data(marta)).settlements.find(s => s.id === gift.id).received_at;
  const stamp = await current();
  assert.ok(stamp);
  assert.equal((await confirm(marta, gift.id)).status, 200);
  assert.equal(await current(), stamp);
  assert.deepEqual(computeBalances(await data(marta)).suggestions, b.suggestions);
  const pay = () => sync(luis, op('settlement.create', { group_id: g, payload: {
    from_member: debtor, to_member: payer, date, amount: 400, expected_debt: 1000, method: 'cash',
  } }));
  assert.equal((await pay()).status, 'ok');
  assert.equal((await pay()).http, 400);
  assert.equal(computeBalances(await data(luis)).suggestions[0].amount, 600);
});
