import { start, agent, PW } from '../helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const app = await start();
const { db } = await import('../../src/db/index.js');
const { throttle, clearThrottle } = await import('../../src/services/auth.js');
test.after(() => app.close());

const rows = (key) => db.prepare('SELECT COUNT(*) n FROM rate_limits WHERE key=?').get(key).n;
const BAD = 'not-the-right-password-1';

/** Runs `code` in a separate node process against the same data directory: a restart, in other words. */
const afterRestart = (code) =>
  execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e',
    `const { throttle } = await import(${JSON.stringify(pathToFileURL('src/services/auth.js').href)});\n${code}`],
  { env: { ...process.env, LOG_LEVEL: 'silent' }, encoding: 'utf8' }).trim();

test('sign-in attempts are counted per IP and user, and the ninth is refused', async () => {
  const a = agent(app);
  assert.equal((await a.post('/api/register', { username: 'rl-ana', password: PW, display_name: 'Ana' })).status, 200);
  await a.post('/api/logout');

  const b = agent(app);
  for (let i = 0; i < 8; i++) {
    assert.equal((await b.post('/api/login', { username: 'rl-ana', password: BAD })).status, 401, `attempt ${i + 1}`);
  }
  const blocked = await b.post('/api/login', { username: 'rl-ana', password: BAD });
  assert.equal(blocked.status, 429);
  // The right password is refused too: the limiter runs before the password is checked.
  assert.equal((await b.post('/api/login', { username: 'rl-ana', password: PW })).status, 429);
});

test('the counters are in the database, so they outlive the process', () => {
  const key = 'restart-test-key';
  for (let i = 0; i < 3; i++) throttle(key, 3, 60e3);
  assert.equal(rows(key), 3);
  assert.throws(() => throttle(key, 3, 60e3), { status: 429 });

  assert.equal(afterRestart(`try { throttle(${JSON.stringify(key)}, 3, 60e3); console.log('allowed'); } catch (e) { console.log(e.status); }`), '429');
});

test('one key running out does not spend another key, and clearing it gives the budget back', () => {
  const mine = 'scope-a', other = 'scope-b';
  for (let i = 0; i < 2; i++) throttle(mine, 2, 60e3);
  assert.throws(() => throttle(mine, 2, 60e3), { status: 429 });
  assert.doesNotThrow(() => throttle(other, 2, 60e3));

  clearThrottle(mine);
  assert.equal(rows(mine), 0);
  assert.doesNotThrow(() => throttle(mine, 2, 60e3));
});

test('an attempt stops counting once its window has passed', () => {
  const key = 'window-test';
  throttle(key, 1, 1); // a window of one millisecond
  db.prepare('UPDATE rate_limits SET expires=? WHERE key=?').run(Date.now() - 1000, key);
  assert.doesNotThrow(() => throttle(key, 1, 60e3));
});

test('attempts arriving together cannot overshoot the limit', async () => {
  const key = 'race-test', max = 5;
  const results = await Promise.all(Array.from({ length: 40 }, async () => {
    try { throttle(key, max, 60e3); return 'ok'; } catch { return 'blocked'; }
  }));
  assert.equal(results.filter((r) => r === 'ok').length, max);
  assert.equal(rows(key), max, 'a key over its limit writes no further rows');
});

test('a locked-out address cannot lock the account for everybody else', async () => {
  const attacker = agent(app);
  assert.equal((await attacker.post('/api/register', { username: 'rl-bob', password: PW, display_name: 'Bob' })).status, 200);
  await attacker.post('/api/logout');

  for (let i = 0; i < 8; i++) await attacker.post('/api/login', { username: 'rl-bob', password: BAD });
  assert.equal((await attacker.post('/api/login', { username: 'rl-bob', password: BAD })).status, 429);

  // Bob, on his own address, signs in as usual: the key holds the address as well as the name.
  const bob = agent(app);
  assert.equal((await bob.post('/api/login', { username: 'rl-bob', password: PW })).status, 200);
});

test('a signed-in user starts again with a full budget', async () => {
  const c = agent(app);
  assert.equal((await c.post('/api/register', { username: 'rl-cleo', password: PW, display_name: 'Cleo' })).status, 200);
  await c.post('/api/logout');

  for (let i = 0; i < 7; i++) assert.equal((await c.post('/api/login', { username: 'rl-cleo', password: BAD })).status, 401);
  assert.equal((await c.post('/api/login', { username: 'rl-cleo', password: PW })).status, 200);
  await c.post('/api/logout');
  for (let i = 0; i < 7; i++) assert.equal((await c.post('/api/login', { username: 'rl-cleo', password: BAD })).status, 401, 'the count started again');
});
