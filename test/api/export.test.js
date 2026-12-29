import { start, agent, PW, op, expense } from '../helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const app = await start(); test.after(() => app.close());
const { db } = await import('../../src/db/index.js');
const { exportUserArchive } = await import('../../src/services/accounts.js');

const ana = agent(app), bob = agent(app), eve = agent(app);
// 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const upload = (who, group, buf) => who('POST', `/api/groups/${group}/receipts`, buf, { 'content-type': 'image/png' });
const user = (username) => db.prepare('SELECT * FROM users WHERE username=?').get(username);

/** Reads the archive with Python's zipfile, so the test does not trust our own writer. */
const read = (buf) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botesplit-export-'));
  const file = path.join(dir, 'export.zip');
  fs.writeFileSync(file, buf);
  const out = execFileSync('python3', ['-c', `
import json, zipfile
z = zipfile.ZipFile(${JSON.stringify(file)})
assert z.testzip() is None
print(json.dumps({'names': z.namelist(), 'data': z.read('botesplit-my-data.json').decode(), 'sizes': {n: len(z.read(n)) for n in z.namelist()}}))
`]).toString();
  fs.rmSync(dir, { recursive: true, force: true });
  const parsed = JSON.parse(out);
  return { names: parsed.names, sizes: parsed.sizes, data: JSON.parse(parsed.data) };
};

let trip, secret, anaReceipt, bobReceipt, secretReceipt;

test.before(async () => {
  await ana.post('/api/register', { username: 'ana-exp', password: PW, display_name: 'Ana' });
  await bob.post('/api/register', { username: 'bob-exp', password: PW, display_name: 'Bob' });
  await eve.post('/api/register', { username: 'eve-exp', password: PW });

  trip = (await ana.post('/api/groups', { name: 'Trip' })).body.id;
  const code = (await ana.get(`/api/groups/${trip}/data`)).body.group.invite_code;
  await bob.post(`/api/join/${code}`, {});
  secret = (await eve.post('/api/groups', { name: "Eve's own" })).body.id;

  anaReceipt = (await upload(ana, trip, PNG)).body.id;
  bobReceipt = (await upload(bob, trip, Buffer.concat([PNG, Buffer.from([0, 1])]))).body.id;
  secretReceipt = (await upload(eve, secret, PNG)).body.id;

  const me = (await ana.get(`/api/groups/${trip}/data`)).body.me;
  await ana.post('/api/sync', { ops: [op('expense.create', { group_id: trip, payload: expense({ description: 'Hotel', paid_by: me, receipt_id: anaReceipt, parts: [{ member_id: me, value: 1 }] }) })] });
});

test('the archive holds the data file and every receipt of the groups the user is in', () => {
  const archive = read(exportUserArchive(user('ana-exp')));
  assert.deepEqual(archive.names.slice().sort(), ['botesplit-my-data.json', `receipts/${anaReceipt}.png`, `receipts/${bobReceipt}.png`].sort());
  // Bob's receipt is in Ana's group, so it is hers to export too, and it is the real image.
  assert.equal(archive.sizes[`receipts/${bobReceipt}.png`], PNG.length + 2);
});

test('each expense points at its receipt, and the receipt at its file in the archive', () => {
  const { data, names } = read(exportUserArchive(user('ana-exp')));
  const group = data.groups.find((g) => g.name === 'Trip');
  const expense = group.expenses.find((e) => e.description === 'Hotel');
  assert.equal(expense.receipt_id, anaReceipt);
  const receipt = group.receipts.find((r) => r.id === anaReceipt);
  assert.equal(receipt.mime, 'image/png');
  assert.equal(receipt.size, PNG.length);
  assert.ok(names.includes(receipt.file), 'the file the JSON names is in the archive');
});

test('the archive never carries another group\'s receipts or any secret', () => {
  const archive = read(exportUserArchive(user('ana-exp')));
  assert.ok(!archive.names.includes(`receipts/${secretReceipt}.png`));
  assert.ok(!JSON.stringify(archive.data).match(/password_hash|token_hash|invite_code|secret/i));
  assert.deepEqual(archive.data.groups.map((g) => g.name), ['Trip']);

  // Eve is in one group of her own and sees nothing of the trip.
  const hers = read(exportUserArchive(user('eve-exp')));
  assert.deepEqual(hers.names.slice().sort(), ['botesplit-my-data.json', `receipts/${secretReceipt}.png`].sort());
});

test('a receipt whose image is gone is still described, but left out of the archive', () => {
  const file = path.join(process.env.DATA_DIR, 'receipts', `${bobReceipt}.img`);
  const image = fs.readFileSync(file);
  fs.rmSync(file);
  try {
    const archive = read(exportUserArchive(user('ana-exp')));
    assert.ok(!archive.names.includes(`receipts/${bobReceipt}.png`));
    assert.ok(archive.data.groups[0].receipts.some((r) => r.id === bobReceipt));
  } finally { fs.writeFileSync(file, image); }
});

test('the endpoint is signed-in only and sends a ZIP attachment', async () => {
  const r = await ana.get('/api/me/export.zip');
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /application\/zip/);
  assert.match(r.headers['content-disposition'], /attachment; filename="botesplit-my-data\.zip"/);
  assert.equal((await agent(app).get('/api/me/export.zip')).status, 401);
});

test('the JSON export keeps working for clients that use it', async () => {
  const r = await ana.get('/api/me/export');
  assert.equal(r.status, 200);
  assert.equal(r.body.profile.username, 'ana-exp');
  assert.equal(r.body.groups[0].receipts.length, 2);
});
