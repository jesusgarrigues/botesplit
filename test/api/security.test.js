import { start, agent, PW } from '../helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';

const app = await start();
test.after(() => app.close());

test('cabeceras de seguridad: CSP sin scripts en línea, sin iframes, nosniff, no-store en la API', async () => {
  const a = agent(app); const r = await a.get('/api/config');
  assert.match(r.headers['content-security-policy'], /script-src 'self'(;|$)/); assert.doesNotMatch(r.headers['content-security-policy'], /script-src[^;]*unsafe-inline/);
  assert.match(r.headers['content-security-policy'], /frame-ancestors 'none'/); assert.equal(r.headers['x-content-type-options'], 'nosniff');
  assert.equal(r.headers['cache-control'], 'no-store'); assert.match(r.headers['referrer-policy'], /no-referrer/);
  const idx = await a.get('/'); assert.equal(idx.status, 200); assert.match(idx.headers['content-security-policy'], /default-src 'self'/);
});
test('registro: política de contraseñas (longitud, comunes, derivadas del usuario)', async () => {
  const a = agent(app);
  for (const [pw, why] of [['corta1', 'corta'], ['password', 'común y corta'], ['contraseña1', 'común'], ['aaaaaaaaaaaa', 'repetida'], ['zoe-zoe-zoe-zoe', 'contiene usuario']]) {
    const r = await a.post('/api/register', { username: 'zoe-zoe', password: pw }); assert.equal(r.status, 400, why);
  }
  const ok = await a.post('/api/register', { username: 'admin1', password: PW, display_name: 'Admin' });
  assert.equal(ok.status, 200); assert.equal(ok.body.role, 'admin'); assert.equal(ok.body.password_hash, undefined);
});
test('las respuestas nunca exponen hashes ni secretos', async () => {
  const a = agent(app); await a.post('/api/login', { username: 'admin1', password: PW });
  const me = await a.get('/api/me'); assert.ok(!JSON.stringify(me.body).match(/hash|secret/i));
  const users = await a.get('/api/admin/users'); assert.ok(!JSON.stringify(users.body).match(/password_hash|\$s2/));
});
test('login: error genérico igual para usuario inexistente y contraseña errónea', async () => {
  const a = agent(app);
  const r1 = await a.post('/api/login', { username: 'admin1', password: 'incorrecta-incorrecta' }); const r2 = await a.post('/api/login', { username: 'nadie', password: 'incorrecta-incorrecta' });
  assert.equal(r1.status, 401); assert.deepEqual(r1.body, r2.body);
});
test('login: bloqueo por intentos repetidos (429)', async () => {
  const a = agent(app); let last;
  for (let i = 0; i < 12; i++) last = await a.post('/api/login', { username: 'bruto', password: 'x'.repeat(12) });
  assert.equal(last.status, 429);
});
test('CSRF: escritura sin cabecera propia, con Origin ajeno o Sec-Fetch-Site cruzado → 403', async () => {
  const a = agent(app); await a.post('/api/login', { username: 'admin1', password: PW });
  assert.equal((await a.post('/api/groups', { name: 'x' }, { 'x-requested-with': '' })).status, 403);
  assert.equal((await a.post('/api/groups', { name: 'x' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await a.post('/api/groups', { name: 'x' }, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await a.post('/api/groups', { name: 'ok' }, { 'sec-fetch-site': 'same-origin' })).status, 200);
});
test('sin sesión → 401; JSON inválido → 400 sin detalles internos', async () => {
  const a = agent(app); assert.equal((await a.get('/api/groups')).status, 401);
  const r = await app.inject({ method: 'POST', url: '/api/login', headers: { 'content-type': 'application/json' }, payload: '{mal' }); assert.equal(r.statusCode, 400); assert.doesNotMatch(r.body, /at |node_modules|SyntaxError/);
});
test('cookie de sesión: HttpOnly + SameSite', async () => {
  const r = await app.inject({ method: 'POST', url: '/api/login', remoteAddress: '10.9.9.9', headers: { 'x-requested-with': 'escote', 'content-type': 'application/json' }, payload: { username: 'admin1', password: PW } });
  const c = String(r.headers['set-cookie']); assert.match(c, /HttpOnly/); assert.match(c, /SameSite=Lax/); assert.match(c, /Path=\//);
});
test('rutas desconocidas de la API devuelven JSON 404, y .well-known no devuelve HTML', async () => {
  const a = agent(app); assert.equal((await a.get('/api/nada')).status, 404); const w = await a.get('/.well-known/oauth-protected-resource'); assert.equal(w.status, 404); assert.ok(!w.text.includes('<html'));
});
test('push: solo servicios push conocidos por HTTPS (anti-SSRF)', async () => {
  const a = agent(app); await a.post('/api/login', { username: 'admin1', password: PW });
  const keys = { p256dh: 'x'.repeat(20), auth: 'y'.repeat(10) };
  for (const endpoint of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://internal.local/x', 'https://evil.com/fcm.googleapis.com', 'https://user:pw@fcm.googleapis.com/x'])
    assert.equal((await a.post('/api/push/subscribe', { endpoint, keys })).status, 400, endpoint);
  assert.equal((await a.post('/api/push/subscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys })).status, 200);
});
test('sesiones: se listan, y cambiar la contraseña cierra las demás', async () => {
  const a = agent(app); const b = agent(app); await a.post('/api/login', { username: 'admin1', password: PW }); await b.post('/api/login', { username: 'admin1', password: PW });
  const list = await a.get('/api/me/sessions'); assert.ok(list.body.length >= 2); assert.equal(list.body.filter((s) => s.current).length, 1);
  assert.equal((await a.post('/api/me/password', { current: PW, password: `${PW}-nueva` })).status, 200);
  assert.equal((await b.get('/api/me')).status, 401); assert.equal((await a.get('/api/me')).status, 200);
});
