import { start, agent, PW } from '../helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';

const app = await start();
test.after(() => app.close());

test('security headers: CSP without inline scripts or framing, nosniff, no-store on the API', async () => {
  const a = agent(app); const r = await a.get('/api/config');
  assert.match(r.headers['content-security-policy'], /script-src 'self'( 'wasm-unsafe-eval')?(;|$)/); assert.doesNotMatch(r.headers['content-security-policy'], /unsafe-eval(?!')|'unsafe-eval'/); assert.doesNotMatch(r.headers['content-security-policy'], /script-src[^;]*unsafe-inline/);
  assert.match(r.headers['content-security-policy'], /style-src 'self'(;|$)/); assert.doesNotMatch(r.headers['content-security-policy'], /style-src[^;]*unsafe-inline/);
  assert.match(r.headers['content-security-policy'], /frame-ancestors 'none'/); assert.equal(r.headers['x-content-type-options'], 'nosniff');
  assert.equal(r.headers['cache-control'], 'no-store'); assert.match(r.headers['referrer-policy'], /no-referrer/);
  const idx = await a.get('/'); assert.equal(idx.status, 200); assert.match(idx.headers['content-security-policy'], /default-src 'self'/);
});
test('registration: password policy (length, common passwords, derived from the username)', async () => {
  const a = agent(app);
  for (const [pw, why] of [['short1', 'short'], ['password', 'common and short'], ['contraseña1', 'common'], ['aaaaaaaaaaaa', 'repeated'], ['zoe-zoe-zoe-zoe', 'contains the username']]) {
    const r = await a.post('/api/register', { username: 'zoe-zoe', password: pw }); assert.equal(r.status, 400, why);
  }
  const ok = await a.post('/api/register', { username: 'admin1', password: PW, display_name: 'Admin' });
  assert.equal(ok.status, 200); assert.equal(ok.body.role, 'admin'); assert.equal(ok.body.password_hash, undefined);
});
test('responses never expose hashes or secrets', async () => {
  const a = agent(app); await a.post('/api/login', { username: 'admin1', password: PW });
  const me = await a.get('/api/me'); assert.ok(!JSON.stringify(me.body).match(/hash|secret/i));
  const users = await a.get('/api/admin/users'); assert.ok(!JSON.stringify(users.body).match(/password_hash|\$s2/));
});
test('login: the same generic error for an unknown user and a wrong password', async () => {
  const a = agent(app);
  const r1 = await a.post('/api/login', { username: 'admin1', password: 'incorrecta-incorrecta' }); const r2 = await a.post('/api/login', { username: 'nadie', password: 'incorrecta-incorrecta' });
  assert.equal(r1.status, 401); assert.deepEqual(r1.body, r2.body);
});
test('login: lockout after repeated attempts (429)', async () => {
  const a = agent(app); let last;
  for (let i = 0; i < 12; i++) last = await a.post('/api/login', { username: 'bruto', password: 'x'.repeat(12) });
  assert.equal(last.status, 429);
});
test('CSRF: a write without the custom header, with a foreign Origin or cross-site Sec-Fetch-Site → 403', async () => {
  const a = agent(app); await a.post('/api/login', { username: 'admin1', password: PW });
  assert.equal((await a.post('/api/groups', { name: 'x' }, { 'x-requested-with': '' })).status, 403);
  assert.equal((await a.post('/api/groups', { name: 'x' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await a.post('/api/groups', { name: 'x' }, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await a.post('/api/groups', { name: 'ok' }, { 'sec-fetch-site': 'same-origin' })).status, 200);
});
test('no session → 401; invalid JSON → 400 without internal details', async () => {
  const a = agent(app); assert.equal((await a.get('/api/groups')).status, 401);
  const r = await app.inject({ method: 'POST', url: '/api/login', headers: { 'content-type': 'application/json' }, payload: '{mal' }); assert.equal(r.statusCode, 400); assert.doesNotMatch(r.body, /at |node_modules|SyntaxError/);
});
test('session cookie: HttpOnly + SameSite', async () => {
  const r = await app.inject({ method: 'POST', url: '/api/login', remoteAddress: '10.9.9.9', headers: { 'x-requested-with': 'botesplit', 'content-type': 'application/json' }, payload: { username: 'admin1', password: PW } });
  const c = String(r.headers['set-cookie']); assert.match(c, /HttpOnly/); assert.match(c, /SameSite=Lax/); assert.match(c, /Path=\//);
});
test('unknown API routes return JSON 404, and .well-known does not return HTML', async () => {
  const a = agent(app); assert.equal((await a.get('/api/nada')).status, 404); const w = await a.get('/.well-known/nada'); assert.equal(w.status, 404); assert.ok(!w.text.includes('<html'));
});
test('push: only known push services over HTTPS (anti-SSRF)', async () => {
  const a = agent(app); await a.post('/api/login', { username: 'admin1', password: PW });
  const keys = { p256dh: 'x'.repeat(20), auth: 'y'.repeat(10) };
  for (const endpoint of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://internal.local/x', 'https://evil.com/fcm.googleapis.com', 'https://user:pw@fcm.googleapis.com/x'])
    assert.equal((await a.post('/api/push/subscribe', { endpoint, keys })).status, 400, endpoint);
  assert.equal((await a.post('/api/push/subscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys })).status, 200);
});
test('sessions: they are listed, and changing the password signs out the others', async () => {
  const a = agent(app); const b = agent(app); await a.post('/api/login', { username: 'admin1', password: PW }); await b.post('/api/login', { username: 'admin1', password: PW });
  const list = await a.get('/api/me/sessions'); assert.ok(list.body.length >= 2); assert.equal(list.body.filter((s) => s.current).length, 1);
  assert.equal((await a.post('/api/me/password', { current: PW, password: `${PW}-nueva` })).status, 200);
  assert.equal((await b.get('/api/me')).status, 401); assert.equal((await a.get('/api/me')).status, 200);
});
