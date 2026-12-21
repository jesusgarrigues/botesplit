import { start, agent, PW } from '../helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const app = await start(); test.after(() => app.close());
const ana = agent(app), bot = agent(app), anon = agent(app);
const REDIRECT = 'https://assistant.example/callback';
const form = (o) => new URLSearchParams(o).toString(); const FORM = { 'content-type': 'application/x-www-form-urlencoded' };
const b64 = (b) => Buffer.from(b).toString('base64url');
const pkce = () => { const verifier = b64(crypto.randomBytes(32)); return { verifier, challenge: b64(crypto.createHash('sha256').update(verifier).digest()) }; };
const mcp = async (token, name, args = {}) => { const r = await anon.post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { authorization: `Bearer ${token}` }); return r.body?.result ? { ...r, out: JSON.parse(r.body.result.content[0].text.startsWith('{') || r.body.result.content[0].text.startsWith('[') ? r.body.result.content[0].text : 'null'), text: r.body.result.content[0].text, isError: r.body.result.isError } : r; };
let clientId, gid, me;

/** The whole connector dance: register → authorize → consent → token. */
async function connect({ auto_apply = false } = {}) {
  const { challenge, verifier } = pkce();
  const q = { client_id: clientId, redirect_uri: REDIRECT, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz' };
  const a = await anon.get(`/oauth/authorize?${form(q)}`); assert.equal(a.status, 302); assert.match(a.headers.location, /^\/#\/oauth\/consent\?/);
  const c = await ana.post('/api/oauth/consent', { ...q, approve: true, auto_apply }); assert.equal(c.status, 200);
  const url = new URL(c.body.redirect); assert.equal(url.origin + url.pathname, REDIRECT); assert.equal(url.searchParams.get('state'), 'xyz');
  return { code: url.searchParams.get('code'), verifier, q };
}
const exchange = (code, verifier) => anon('POST', '/oauth/token', form({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: clientId, redirect_uri: REDIRECT }), FORM);

test.before(async () => {
  me = (await ana.post('/api/register', { username: 'ana-oauth', password: PW, display_name: 'Ana' })).body;
  await ana.post('/api/groups', { name: 'Trip', currency: 'EUR' }).then((r) => { gid = r.body.id; });
  await bot.post('/api/register', { username: 'bot-oauth', password: PW, display_name: 'Other' });
});

test('discovery: protected-resource and authorization-server metadata, and /mcp points to them on 401', async () => {
  const pr = (await anon.get('/.well-known/oauth-protected-resource')).body; assert.match(pr.resource, /\/mcp$/); assert.equal(pr.authorization_servers.length, 1);
  const as = (await anon.get('/.well-known/oauth-authorization-server')).body; assert.deepEqual(as.code_challenge_methods_supported, ['S256']); assert.match(as.token_endpoint, /\/oauth\/token$/); assert.match(as.registration_endpoint, /\/oauth\/register$/);
  const r = await anon.post('/mcp', { jsonrpc: '2.0', id: 1, method: 'ping' }); assert.equal(r.status, 401); assert.match(r.headers['www-authenticate'], /resource_metadata="[^"]+oauth-protected-resource"/);
  assert.equal((await anon('OPTIONS', '/oauth/token', undefined, { origin: 'https://x.example' })).status, 204);
});

test('dynamic client registration only accepts safe redirect addresses', async () => {
  for (const bad of [['http://evil.example/cb'], ['javascript:alert(1)'], ['https://a.example/cb#frag'], [], 'nope']) assert.equal((await anon.post('/oauth/register', { client_name: 'x', redirect_uris: bad })).status, 400, JSON.stringify(bad));
  const r = await anon.post('/oauth/register', { client_name: 'My <b>Assistant</b>', redirect_uris: [REDIRECT, 'http://localhost:7777/cb'] }); assert.equal(r.status, 201); assert.equal(r.body.token_endpoint_auth_method, 'none'); assert.equal(r.body.client_name, 'My bAssistant/b');
  clientId = r.body.client_id;
});

test('authorization request is validated and never redirects to an unverified address', async () => {
  const { challenge } = pkce(); const ok = { client_id: clientId, redirect_uri: REDIRECT, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256' };
  for (const patch of [{ redirect_uri: 'https://evil.example/cb' }, { client_id: 'nope' }, { code_challenge_method: 'plain' }, { code_challenge: 'short' }, { response_type: 'token' }]) {
    const r = await anon.get(`/oauth/authorize?${form({ ...ok, ...patch })}`); assert.equal(r.status, 400, JSON.stringify(patch)); assert.ok(!r.headers.location);
  }
  assert.equal((await anon.post('/api/oauth/consent', { ...ok, approve: true })).status, 401); // consent needs a signed-in person
  const deny = await ana.post('/api/oauth/consent', { ...ok, approve: false, state: 's1' }); assert.match(deny.body.redirect, /error=access_denied/); assert.match(deny.body.redirect, /state=s1/);
});

test('code + PKCE → tokens; the code is single-use and a wrong verifier fails', async () => {
  const bad = await connect(); assert.equal((await exchange(bad.code, 'wrong-verifier-wrong-verifier-wrong-verifier-123')).status, 400);
  assert.equal((await exchange(bad.code, bad.verifier)).status, 400, 'a failed attempt burns the code');
  const g = await connect(); const t = await exchange(g.code, g.verifier); assert.equal(t.status, 200); assert.match(t.body.access_token, /^bs_at_/); assert.equal(t.body.token_type, 'Bearer'); assert.ok(t.body.expires_in > 0);
  assert.equal((await exchange(g.code, g.verifier)).status, 400, 'code reuse');
  const other = await anon('POST', '/oauth/token', form({ grant_type: 'authorization_code', code: 'x', code_verifier: 'y', client_id: clientId, redirect_uri: 'https://evil.example/cb' }), FORM); assert.equal(other.status, 400);
});

test('MCP over OAuth: reads work; writes are PROPOSALS the person confirms in the app', async () => {
  const g = await connect(); const tok = (await exchange(g.code, g.verifier)).body.access_token;
  assert.equal((await mcp(tok, 'list_groups')).out[0].name, 'Trip');
  const members = (await mcp(tok, 'get_group_members', { group_id: gid })).out; const anaId = members[0].member_id;
  const p = await mcp(tok, 'create_expense', { group_id: gid, description: 'Taxi', amount: 12.5, paid_by_member_id: anaId, participant_member_ids: [anaId] });
  assert.equal(p.out.status, 'pending_confirmation'); assert.equal((await ana.get(`/api/groups/${gid}/data`)).body.expenses.length, 0, 'nothing changed yet');
  const pend = (await ana.get('/api/actions')).body; assert.equal(pend.length, 1); assert.match(pend[0].summary, /Taxi/);
  assert.equal((await bot.post(`/api/actions/${pend[0].id}/confirm`)).status, 404, 'only its owner can confirm');
  assert.equal((await ana.post(`/api/actions/${pend[0].id}/confirm`)).status, 200);
  const ex = (await ana.get(`/api/groups/${gid}/data`)).body.expenses; assert.equal(ex.length, 1); assert.equal(ex[0].amount, 1250);
  const rej = await mcp(tok, 'create_group', { name: 'Flat' }); assert.equal(rej.out.status, 'pending_confirmation'); await ana.del(`/api/actions/${(await ana.get('/api/actions')).body[0].id}`); assert.equal((await ana.get('/api/actions')).body.length, 0);
  const badArgs = await mcp(tok, 'create_expense', { group_id: gid, description: 'x', amount: -3 }); assert.ok(badArgs.isError);
  const notMine = await mcp(tok, 'create_expense', { group_id: 99999, description: 'x', amount: 3 }); assert.ok(notMine.isError);
  const pay = await mcp(tok, 'record_settlement', { group_id: gid, from_member_id: anaId, to_member_id: anaId, amount: 5, methods: [{ method: 'cash', amount: 2 }, { method: 'bank_transfer', amount: 2 }] }); assert.ok(pay.isError, 'the methods must add up (and nobody pays themselves)');
  assert.equal((await mcp(tok, 'list_payment_methods')).out.some((m) => m.id === 'cash'), true);
});

test('auto-apply is opt-in per connection and can be switched off', async () => {
  const g = await connect({ auto_apply: true }); const tok = (await exchange(g.code, g.verifier)).body.access_token;
  const made = await mcp(tok, 'create_community', { name: 'Friends', currency: 'EUR' }); assert.equal(made.out.status, 'applied'); assert.ok(made.out.id);
  assert.equal((await ana.get('/api/communities')).body.some((c) => c.name === 'Friends'), true);
  const app1 = (await ana.get('/api/apps')).body; assert.equal(app1.length, 1); assert.equal(app1[0].auto_apply, true);
  await ana.patch(`/api/apps/${app1[0].id}`, { auto_apply: false });
  assert.equal((await mcp(tok, 'create_community', { name: 'Family' })).out.status, 'pending_confirmation');
  await ana.del(`/api/actions/${(await ana.get('/api/actions')).body[0].id}`);
});

test('refresh tokens rotate; reusing an old one revokes the whole connection; revoking kills the access token', async () => {
  const g = await connect(); const t1 = (await exchange(g.code, g.verifier)).body;
  const refresh = (rt) => anon('POST', '/oauth/token', form({ grant_type: 'refresh_token', refresh_token: rt, client_id: clientId }), FORM);
  const t2 = await refresh(t1.refresh_token); assert.equal(t2.status, 200); assert.notEqual(t2.body.refresh_token, t1.refresh_token);
  assert.equal((await mcp(t2.body.access_token, 'list_groups')).out[0].name, 'Trip');
  assert.equal((await refresh(t1.refresh_token)).status, 400, 'reuse is refused…');
  assert.equal((await anon.post('/mcp', { jsonrpc: '2.0', id: 1, method: 'ping' }, { authorization: `Bearer ${t2.body.access_token}` })).status, 401, '…and revokes everything of that grant');
  const g2 = await connect(); const t3 = (await exchange(g2.code, g2.verifier)).body; const grants = (await ana.get('/api/apps')).body;
  await ana.del(`/api/apps/${grants[0].id}`); assert.equal((await anon.post('/mcp', { jsonrpc: '2.0', id: 1, method: 'ping' }, { authorization: `Bearer ${t3.access_token}` })).status, 401);
});

test('an OAuth token of one person cannot reach another person’s groups; legacy read tokens cannot propose changes', async () => {
  const g = await connect(); const tok = (await exchange(g.code, g.verifier)).body.access_token;
  assert.ok((await mcp(tok, 'get_group_balances', { group_id: 424242 })).isError);
  const legacy = (await ana.post('/api/tokens', { name: 'old', scope: 'read' })).body.token;
  assert.ok((await mcp(legacy, 'create_group', { name: 'Nope' })).isError);
  assert.equal((await mcp(legacy, 'list_groups')).out.length, 1);
  void me;
});

test('personal receipt review requires the selected grant and accepts one validated reading', async () => {
  const grant = await connect();
  const token = (await exchange(grant.code, grant.verifier)).body.access_token;
  const apps = (await ana.get('/api/apps')).body;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const { id } = (await ana('POST', '/api/groups/' + gid + '/receipts', PNG, { 'content-type': 'image/png' })).body;
  const req = { grant: apps[0].id, id };
  const path = '/api/receipt-review';
  assert.equal((await bot.post(path, req)).status, 404);
  const { code } = (await ana.post(path, req)).body;
  assert.ok(code);
  assert.equal((await bot.post(path + '/check', { code })).status, 404);
  const read = () => anon.post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_shared_receipt', arguments: { code } } }, { authorization: 'Bearer ' + token });
  const send = amount_cents => mcp(token, 'return_receipt_reading', { code, amount_cents, merchant: 'Market' });
  assert.ok((await send(100)).isError);
  assert.equal((await read()).body.result.content[0].data, PNG.toString('base64'));
  assert.ok((await send(-10)).isError);
  assert.ok((await send(245)).out.submitted_for_review);
  assert.ok((await send(246)).isError);
  assert.ok((await read()).body.result.isError);
  assert.equal((await ana.post(path + '/check', { code })).body.result.amount, 245);
  await ana.post(path + '/check', { code, cancel: true });
  assert.equal((await ana.post(path + '/check', { code })).status, 404);
});
