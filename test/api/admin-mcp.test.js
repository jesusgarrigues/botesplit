import { start, agent, PW, op, expense } from '../helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';

const app = await start(); test.after(() => app.close());
const admin = agent(app), ana = agent(app), bob = agent(app);
let gAna, gBob, tokAdmin, tokAna;
const mcp = async (token, body) => { const r = await app.inject({ method: 'POST', url: '/mcp', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, payload: body, remoteAddress: '10.1.1.1' }); return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null }; };
const call = (token, name, args = {}) => mcp(token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });

test.before(async () => {
  await admin.post('/api/register', { username: 'root', password: PW });
  await ana.post('/api/register', { username: 'ana', password: PW, display_name: 'Ana' }); await bob.post('/api/register', { username: 'bob', password: PW, display_name: 'Bob' });
  gAna = (await ana.post('/api/groups', { name: 'Piso de Ana' })).body.id; gBob = (await bob.post('/api/groups', { name: 'Secreto de Bob' })).body.id;
  const d = (await ana.get(`/api/groups/${gAna}/data`)).body;
  await ana.post('/api/sync', { ops: [op('expense.create', { group_id: gAna, payload: expense({ description: 'Alquiler', amount: 80000, paid_by: d.me, parts: [{ member_id: d.me, value: 1 }] }) })] });
  tokAdmin = (await admin.post('/api/tokens', { name: 'mcp' })).body.token; tokAna = (await ana.post('/api/tokens', { name: 'mcp' })).body.token;
});

test('administration: the admin sees ALL groups; a regular user cannot enter', async () => {
  const r = await admin.get('/api/admin/groups'); assert.equal(r.status, 200); assert.equal(r.body.length, 2);
  assert.equal((await ana.get('/api/admin/groups')).status, 403); assert.equal((await ana.get('/api/admin/users')).status, 403); assert.equal((await ana.get('/api/admin/audit')).status, 403);
  const det = await admin.get(`/api/admin/groups/${gBob}`); assert.equal(det.status, 200); assert.equal(det.body.group.invite_code, undefined); // the invitation code is not leaked
});
test('user mode: the admin only sees their own groups, not others\'', async () => {
  assert.deepEqual((await admin.get('/api/groups')).body, []); assert.equal((await admin.get(`/api/groups/${gBob}/data`)).status, 404);
});
test('MCP: the admin\'s token does NOT see others\' groups (user mode only), not even by ID', async () => {
  const l = await call(tokAdmin, 'list_groups'); assert.deepEqual(JSON.parse(l.body.result.content[0].text), []);
  const x = await call(tokAdmin, 'get_group_balances', { group_id: gBob }); assert.equal(x.body.result.isError, true);
  const y = await call(tokAna, 'get_group_balances', { group_id: gBob }); assert.equal(y.body.result.isError, true);
  const ok = await call(tokAna, 'list_expenses', { group_id: gAna, query: 'alq' }); assert.equal(JSON.parse(ok.body.result.content[0].text)[0].amount, '800.00');
});
test('monthly assistant comparison uses the group currency and checks membership', async () => {
  const compare = (group_id, month) => call(tokAna, 'compare_monthly_spending', { group_id, month });
  const result = JSON.parse((await compare(gAna, '2026-12')).body.result.content[0].text);
  assert.equal(result.total, '800.00');
  assert.equal(result.previous, '2026-11');
  assert.equal((await compare(gBob, '2026-12')).body.result.isError, true);
  assert.equal((await compare(gAna, '2026-13')).body.result.isError, true);
});
test('MCP: protocol, authentication and read-only tools', async () => {
  assert.equal((await mcp('bs_falso', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status, 401);
  const init = await mcp(tokAna, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }); assert.equal(init.body.result.serverInfo.name, 'botesplit');
  const list = await mcp(tokAna, { jsonrpc: '2.0', id: 2, method: 'tools/list' }); assert.ok(list.body.result.tools.length >= 6); assert.ok(list.body.result.tools.filter((t) => !['create_expense_draft', 'create_expense', 'record_settlement', 'record_community_payment', 'create_group', 'create_community'].includes(t.name)).every((t) => t.annotations.readOnlyHint === true && !/(create|update|delete|add)/.test(t.name))); assert.equal(list.body.result.tools.find((t) => t.name === 'create_expense_draft').annotations.readOnlyHint, false);
  assert.equal((await mcp(tokAna, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'delete_group' } })).body.error.code, -32602);
  const cookie = (await app.inject({ method: 'GET', url: '/mcp' })).statusCode; assert.equal(cookie, 405);
  // the session cookie does NOT work for MCP
  const r = await app.inject({ method: 'POST', url: '/mcp', headers: { cookie: 'botesplit=abc', 'content-type': 'application/json' }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } }); assert.equal(r.statusCode, 401);
});
test('MCP: an expired or revoked token stops working; the token is not stored in clear', async () => {
  const t = (await ana.post('/api/tokens', { name: 'temp', days: 1 })).body.token; assert.equal((await mcp(t, { jsonrpc: '2.0', id: 1, method: 'ping' })).status, 200);
  const list = (await ana.get('/api/tokens')).body; assert.ok(!JSON.stringify(list).includes(t));
  const { db } = await import('../../src/db/index.js'); db.prepare("UPDATE api_tokens SET expires_at=1 WHERE name='temp'").run(); assert.equal((await mcp(t, { jsonrpc: '2.0', id: 1, method: 'ping' })).status, 401);
  const id = list.find((x) => x.name === 'mcp').id; await ana.del(`/api/tokens/${id}`); assert.equal((await mcp(tokAna, { jsonrpc: '2.0', id: 1, method: 'ping' })).status, 401);
});
test('optional alerts: hidden until the administrator enables them', async () => {
  assert.ok(!(await bob.get('/api/me/notifications')).body.find((n) => n.type === 'weekly_summary'));
  assert.equal((await ana.put('/api/admin/settings', { notifications: [] })).status, 403);
  await admin.put('/api/admin/settings', { notifications: [{ type: 'weekly_summary', enabled: true }] });
  assert.ok((await bob.get('/api/me/notifications')).body.find((n) => n.type === 'weekly_summary'));
});
test('in-app alerts: an expense notifies the other members, not the author', async () => {
  const code = (await ana.get(`/api/groups/${gAna}/data`)).body.group.invite_code; await bob.post(`/api/join/${code}`, {});
  const d = (await ana.get(`/api/groups/${gAna}/data`)).body;
  await ana.post('/api/sync', { ops: [op('expense.create', { group_id: gAna, payload: expense({ description: 'Luz', paid_by: d.me, parts: [{ member_id: d.me, value: 1 }] }) })] });
  assert.ok((await bob.get('/api/notifications')).body.items.some((n) => n.type === 'expense_added')); assert.ok(!(await ana.get('/api/notifications')).body.items.some((n) => n.type === 'expense_added'));
});
test('OIDC providers: the secret is encrypted at rest and never returned', async () => {
  const r = await admin.post('/api/admin/providers', { slug: 'idp', name: 'IdP', issuer: 'https://auth.example.com', client_id: 'x', client_secret: 'super-secreto-123' }); assert.equal(r.status, 200);
  const list = await admin.get('/api/admin/providers'); assert.ok(!JSON.stringify(list.body).includes('super-secreto')); assert.equal(list.body[0].has_secret, true);
  const { db } = await import('../../src/db/index.js'); const raw = db.prepare('SELECT client_secret_enc FROM oidc_providers').get().client_secret_enc; assert.match(raw, /^v1:/); assert.ok(!raw.includes('super-secreto'));
  assert.equal((await admin.post('/api/admin/providers', { slug: 'x', name: 'x', issuer: 'ftp://malo', client_id: 'x' })).status, 400);
  assert.equal((await admin.put('/api/admin/settings', { password_login_enabled: false })).status, 200); // there is an active provider → allowed
  await admin.put('/api/admin/settings', { password_login_enabled: true });
});
test('password sign-in cannot be disabled without a federated provider (prevents locking yourself out)', async () => {
  const a2 = agent(app); await admin.del(`/api/admin/providers/1`);
  assert.equal((await admin.put('/api/admin/settings', { password_login_enabled: false })).status, 400); void a2;
});
test('audit: failed sign-ins and administration actions are recorded', async () => {
  await agent(app).post('/api/login', { username: 'root', password: 'incorrecta-incorrecta' });
  const a = (await admin.get('/api/admin/audit')).body.map((x) => x.action); for (const k of ['register', 'login.fail', 'admin.settings.update', 'admin.group.view', 'token.create']) assert.ok(a.includes(k), k);
});
test('GDPR: exporting my data and deleting my account keeps the history, anonymised', async () => {
  const exp = await bob.get('/api/me/export'); assert.equal(exp.status, 200); assert.equal(exp.body.profile.username, 'bob'); assert.ok(!JSON.stringify(exp.body).match(/password_hash|token_hash/));
  assert.equal((await bob.del('/api/me', { confirm: 'otro', password: PW })).status, 400); assert.equal((await bob.del('/api/me', { confirm: 'bob', password: 'mala-mala-mala' })).status, 403);
  assert.equal((await bob.del('/api/me', { confirm: 'bob', password: PW })).status, 200); assert.equal((await bob.get('/api/me')).status, 401);
  const det = (await admin.get(`/api/admin/groups/${gAna}`)).body; assert.ok(det.members.some((m) => m.name === 'Deleted user' && m.user_id === null));
  assert.ok(!(await admin.get('/api/admin/groups')).body.some((g) => g.id === gBob)); // their group with nobody else is deleted
});
test('the only administrator cannot delete their account', async () => {
  assert.equal((await admin.del('/api/me', { confirm: 'root', password: PW })).status, 400);
});
