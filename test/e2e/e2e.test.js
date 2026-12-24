// E2E with a real Chrome (playwright-core). Env: CHROME_PATH (default: system Chrome), E2E_PORT.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, request } from 'playwright-core';

const PORT = Number(process.env.E2E_PORT) || 3199; const BASE = `http://localhost:${PORT}`;
const PW = 'a-long-and-unique-key-77';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'botesplit-e2e-'));
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), LOG_LEVEL: 'warn' }, stdio: 'inherit' });
for (let i = 0; i < 50; i++) { try { if ((await fetch(`${BASE}/healthz`)).ok) break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, bypassCSP: true, locale: 'en-US', timezoneId: 'Europe/Madrid' }); // bypassCSP only to inject axe in the test
const page = await ctx.newPage(); const jsErrors = [];
page.on('pageerror', (e) => jsErrors.push(e.message));
test.after(async () => { await browser.close(); server.kill(); });

const apiAs = async (user, fn) => { // an independent session over the API (another «person/device»)
  const req = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { 'x-requested-with': 'botesplit' } });
  await req.post('/api/login', { data: { username: user, password: PW } }); try { return await fn(req); } finally { await req.dispose(); }
};
const netbarMatches = (re) => page.waitForFunction((src) => new RegExp(src).test(document.querySelector('#netbar')?.innerText || ''), re.source, { timeout: 10000 });
const row = (txt) => page.locator('#list .item', { hasText: txt });
async function axe(name, p = page) {
  await p.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' });
  const r = await p.evaluate(() => globalThis.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] }));
  const v = r.violations.map((x) => `${x.id} (${x.impact}): ${x.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`);
  assert.deepEqual(v, [], `Accessibility in «${name}»`);
}

test('sign-up and creating a group (online)', async () => {
  await page.goto(BASE); await page.waitForSelector('#f'); await axe('sign-up');
  await page.fill('[name=username]', 'ana'); await page.fill('[name=display_name]', 'Ana'); await page.fill('[name=password]', PW); await page.click('#f button');
  await page.waitForSelector('.nav'); await axe('empty group list');
  await page.click('#new'); await page.fill('.modal [name=name]', 'Trip'); await page.fill('[data-budget=total]', '100,00'); await axe('new group dialog'); await page.click('.modal button.block');
  await page.waitForSelector('#dep'); // new common funds open at the first contribution
  await page.click('#add'); assert.equal(await page.inputValue('#ef [name=payer]'), 'pool'); await page.keyboard.press('Escape');
  await page.click('[data-tab=members]'); await page.click('#ghost'); await page.fill('.modal [name=name]', 'Luis'); await page.click('.modal button.block'); await page.waitForSelector('text=Luis');
  await page.click('[data-tab=expenses]'); await page.click('#add'); await axe('new expense dialog');
  await page.fill('#ef [name=amount]', '21.95');
  const amounts = await page.locator('#ef [data-calc]').allTextContents();
  assert.match(amounts[0], /10\.98/); assert.match(amounts[1], /10\.97/);
  await page.fill('#ef [name=description]', 'Dinner'); await page.fill('#ef [name=amount]', '60'); await page.click('#ef button.grow'); await page.waitForSelector('#list >> text=Dinner');
  await page.click('#quick-pay'); await page.waitForSelector('#sf'); await page.keyboard.press('Escape');
  await page.fill('#q', 'Dinn');
  await page.click('[data-tab=balances]'); await axe('balances');
  await page.click('[data-request]');
  await page.waitForSelector('.pay-request img', { timeout: 5000 });
  assert.match(await page.getAttribute('.pay-request img', 'src'), /^data:image\/gif/);
  await axe('request payment'); await page.keyboard.press('Escape');
  await page.click('[data-debt]'); await page.fill('#forgive input', '10');
  assert.match(await page.locator('#forgive [role=status]').innerText(), /20.00/);
  await axe('partial debt forgiveness'); await page.keyboard.press('Escape');
   await page.click('[data-tab=fund]'); await axe('fund'); await page.click('[data-tab=summary]'); await axe('summary'); await page.click('[data-tab=members]'); await axe('members'); await page.click('[data-tab=expenses]');
  assert.equal(await page.inputValue('#q'), 'Dinn'); await page.fill('#q', '');
});

test('budgets show remaining spending and overspending separately from the fund', async () => {
  assert.match(await page.innerText('#budget-link'), /Remaining.*40.00/);
  await page.click('#budget-link');
  assert.equal(await page.locator('.month-chart button').count(), 6);
  assert.match(await page.innerText('.personal-month'), /30.00/);
  await page.click('.month-chart button:nth-child(5)');
  assert.match(await page.innerText('#comparison .trend-total'), /0.00/);
  await page.selectOption('#period', { index: 0 });
  assert.match(await page.innerText('#comparison .trend-total'), /60.00/);
  await page.click('#edit-budget');
  await page.fill('#limits [data-budget=total]', '75');
  await page.click('#limits button');
  await page.waitForSelector('.budget-panel .near', { timeout: 5000 });
  assert.match(await page.innerText('.budget-panel .near'), /Near budget limit.*Remaining.*15.00/);
  await page.click('#edit-budget');
  await page.fill('#limits [data-budget=total]', '50');
  await page.fill('#limits [data-budget=food]', '30');
  await page.click('#limits button');
  await page.waitForSelector('.budget-panel .over', { timeout: 5000 });
  assert.match(await page.innerText('.budget-panel'), /Over budget.*10.00/);
  assert.equal(await page.locator('.budget-panel progress').count(), 2);
  await page.click('[data-tab=fund]');
  assert.match(await page.innerText('.wallet .balance'), /0.00/);
  await page.click('[data-tab=expenses]');
});

test('a fund target and a future expense do not modify the current balance', async () => {
  await page.click('[data-tab=fund]');
  await page.click('#goal');
  await page.fill('[data-budget=goal]', '500,50');
  await page.click('.modal button.block');
  await page.waitForSelector('progress[max="50050"]', { timeout: 5000 });
  assert.match(await page.innerText('.wallet .balance'), /0.00/);
  await page.click('[data-tab=summary]');
  await page.click('#repeat');
  await page.selectOption('#schedule [name=cadence]', 'weekly');
  assert.match(await page.innerText('#split-preview'), /Luis/);
  await page.click('#schedule button');
  await page.waitForSelector('[data-plan]', { timeout: 5000 });
  assert.match(await page.innerText('[data-plan]'), /Dinner/);
  await page.click('[data-plan] [data-action=remove]');
  await page.click('[data-yes]');
  await page.waitForSelector('#repeat', { timeout: 5000 });
  assert.equal(await page.locator('[data-plan]').count(), 0);
  await page.click('[data-tab=expenses]');
});

test('quick actions, duplicate cancellation, personal activity and CSV download', async () => {
  await page.goto(BASE + '/#/');
  await page.click('#quick-add');
  await page.click('[data-quick=expense]');
  await page.fill('#ef [name=description]', 'Dinner');
  await page.fill('#ef [name=amount]', '60');
  await page.click('#ef button.grow');
  await page.waitForSelector('[data-yes]', { timeout: 5000 });
  await page.keyboard.press('Escape');
  assert.equal(await page.inputValue('#ef [name=amount]'), '60');
  assert.equal(await page.isEnabled('#ef button.grow'), true);
  await page.keyboard.press('Escape');
  await page.click('[data-tab=summary]');
  await page.locator('[data-history]').first().click();
  assert.match(await page.locator('.modal').innerText(), /Dinner/);
  await page.keyboard.press('Escape');
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#csv')]);
  assert.match(fs.readFileSync(await file.path(), 'utf8'), /Dinner.*60\.00/);
  await page.click('[data-tab=expenses]');
});

test('recording a payment: date and method, with the methods of the installation country', async () => {
  const cfg = await (await fetch(`${BASE}/api/config`)).json(); assert.equal(cfg.country, 'US'); // from the browser region (en-US) of the first administrator
  assert.ok(cfg.payment_methods.some((m) => m.id === 'venmo') && cfg.payment_methods.some((m) => m.id === 'zelle'));
  await page.click('[data-tab=balances]'); await page.click('[data-settle]'); await page.waitForSelector('#sf');
  assert.ok(await page.locator('#sf [data-m] option', { hasText: 'Venmo' }).count()); assert.ok(await page.locator('#sf [data-m] option', { hasText: 'Cash' }).count());
  await axe('record payment dialog');
  await page.fill('#sf [name=amount]', '12');
  assert.match(await page.innerText('.debt-preview'), /18.00/);
  await page.fill('#sf [name=amount]', '30');
  await page.click('#addpart'); assert.equal(await page.locator('#sf .part').count(), 2); await axe('payment dialog with several methods'); await page.locator('#sf [data-rm]').first().click(); assert.equal(await page.locator('#sf .part').count(), 1);
  await page.fill('#sf [name=date]', '2026-12-01'); await page.selectOption('#sf [data-m]', 'zelle'); await page.click('#sf button.block'); await page.waitForSelector('text=Zelle');
  assert.match(await page.locator('main').innerText(), /Dec 1, 2026 · Zelle/);
  await page.click('[data-received]'); await page.click('[data-yes]');
  await page.waitForSelector('[data-proof]', { timeout: 5000 });
  const [proof] = await Promise.all([page.waitForEvent('download'), page.click('[data-proof]')]);
  assert.match(fs.readFileSync(await proof.path(), 'utf8'), /Luis → Ana/);
  await page.click('[data-tab=expenses]');
});

test('the app installs and starts WITHOUT a connection from the Service Worker', async () => {
  await page.evaluate(() => navigator.serviceWorker.ready); await page.reload(); await page.waitForFunction(() => navigator.serviceWorker.controller);
  await ctx.setOffline(true); await page.reload(); await page.waitForSelector('.nav', { timeout: 10000 }); await page.evaluate(() => { location.hash = '#/'; });
  await page.waitForFunction(() => document.querySelector('#netbar') && !document.querySelector('#netbar').hidden);
  await netbarMatches(/Offline/);
  await page.locator('a.fund-tile', { hasText: 'Trip' }).click();
  await page.waitForSelector('#dep');
  await page.click('[data-tab=expenses]'); await page.waitForSelector('#list >> text=Dinner'); // saved data
  assert.match(await page.locator('main').innerText(), /saved on this device/i);
});

test('offline: add, edit, delete and use the fund; balances estimated instantly', async () => {
  await page.click('#add'); await page.fill('#ef [name=description]', 'Taxi'); await page.fill('#ef [name=amount]', '20'); await page.click('#ef button.grow');
  await page.waitForSelector('#list >> text=Taxi'); assert.match(await row('Taxi').innerText(), /pending/);
  await netbarMatches(/1 change waiting/);
  await row('Taxi').click(); await page.fill('#ef [name=amount]', '30'); await page.click('#ef button.grow'); await page.waitForSelector('#list >> text=30.00');
  await netbarMatches(/1 change waiting/); // still ONE operation (create+edit merged)
  await page.click('[data-tab=fund]'); await page.click('#dep'); await page.fill('.modal [name=amount]', '100'); await page.click('.modal button.block'); await page.waitForSelector('text=pending');
  await netbarMatches(/2 changes waiting/);
  await page.click('[data-tab=balances]'); assert.match(await page.locator('main').innerText(), /estimated/);
  await page.click('[data-tab=expenses]'); await row('Dinner').click(); await page.click('#del'); await page.click('.modal [data-yes]');
  await netbarMatches(/3 changes waiting/);
  await page.waitForSelector('#list >> text=Taxi');
  const balance = await page.locator('.balance').innerText();
  await page.click('.nav a[href="#/"]'); await page.waitForSelector('.wallet');
  assert.equal(await page.locator('.balance').innerText(), balance);
  await page.locator('a.fund-tile', { hasText: 'Trip' }).click();
  await page.waitForSelector('#dep');
  await page.click('[data-tab=expenses]'); await page.waitForSelector('#list >> text=Taxi');
  await page.click('[data-tab=members]'); await page.click('#ghost'); await page.fill('.modal [name=name]', 'Zoe'); await page.click('.modal button.block');
  await page.waitForSelector('.toast.err'); assert.match(await page.locator('.toast.err').first().innerText(), /needs internet/); await page.keyboard.press('Escape');
  await axe('offline mode with pending changes');
});

test('when the network returns it syncs by itself, without duplicates', async () => {
  await ctx.setOffline(false);
  await page.waitForFunction(() => document.querySelector('#netbar')?.hidden, null, { timeout: 25000 });
  await page.click('[data-tab=expenses]'); await page.waitForSelector('#list >> text=Taxi');
  assert.equal(await page.locator('#list .item').count(), 1); assert.doesNotMatch(await page.locator('#list').innerText(), /pending/);
  const d = await apiAs('ana', (r) => r.get('/api/groups/1/data').then((x) => x.json())); assert.deepEqual(d.expenses.map((e) => [e.description, e.amount]), [['Taxi', 3000]]); assert.equal(d.pool_moves.length, 1);
});

test('network cut IN THE MIDDLE of a sync: the retry does not duplicate (idempotency)', async () => {
  let cut = true;
  await page.route('**/api/sync', async (route) => { try { if (cut) { cut = false; await route.fetch(); await route.abort('connectionfailed'); } else await route.continue(); } catch { /* route already handled */ } });
  await page.click('#add'); await page.fill('#ef [name=description]', 'Toll'); await page.fill('#ef [name=amount]', '12'); await page.click('#ef button.grow');
  await page.waitForFunction(() => document.querySelector('#netbar') && !document.querySelector('#netbar').hidden);
  await page.unroute('**/api/sync'); await page.evaluate(() => dispatchEvent(new Event('online')));
  await page.waitForFunction(() => document.querySelector('#netbar')?.hidden, null, { timeout: 25000 });
  const d = await apiAs('ana', (r) => r.get('/api/groups/1/data').then((x) => x.json())); assert.equal(d.expenses.filter((e) => e.description === 'Toll').length, 1);
});

test('conflict: I edit offline an expense someone else changed → guided review', async () => {
  await page.reload(); await page.waitForSelector('#list >> text=Taxi');
  await ctx.setOffline(true);
  await row('Taxi').click(); await page.fill('#ef [name=description]', 'Airport taxi'); await page.click('#ef button.grow'); await page.waitForSelector('#list >> text=Airport taxi');
  await apiAs('ana', async (r) => { const d = await (await r.get('/api/groups/1/data')).json(); const e = d.expenses.find((x) => x.description === 'Taxi');
    const res = await r.post('/api/sync', { data: { ops: [{ client_id: crypto.randomUUID(), type: 'expense.update', target_id: e.id, base_version: e.version, payload: { description: 'Taxi (other)', amount: 3000, from_pool: false, paid_by: e.paid_by, category: 'transport', split_type: 'equal', date: e.date, notes: '', parts: e.shares.map((s) => ({ member_id: s.member_id, value: 1 })) } }] } }); assert.equal((await res.json()).results[0].status, 'ok'); });
  await ctx.setOffline(false);
  await page.waitForSelector('#nb-rev', { timeout: 25000 }); await axe('conflict banner');
  await page.click('#nb-rev'); await page.waitForSelector('.modal >> text=Someone changed this expense'); await axe('conflict review');
  await page.click('.modal [data-act=force]'); await page.waitForSelector('#netbar[hidden]', { state: 'attached', timeout: 15000 });
  const d = await apiAs('ana', (r) => r.get('/api/groups/1/data').then((x) => x.json())); assert.ok(d.expenses.some((e) => e.description === 'Airport taxi'));
});

test('receipt: photo attached, read ON THE DEVICE (local OCR), and saved with the expense', async () => {
  await page.click('#add');
  // Draw a receipt on a canvas and use it as the "photo"
  const b64 = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 900; c.height = 700; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 900, 700); g.fillStyle = '#000'; g.font = 'bold 48px Arial';
    ['SUPER MARKET LTD', 'Date: 25/12/2026', 'Milk        1.20', 'Bread       0.85', 'TOTAL       23.45'].forEach((l, i) => g.fillText(l, 40, 90 + i * 100)); return c.toDataURL('image/png').split(',')[1]; });
  await page.setInputFiles('#rfile', { name: 'receipt.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') });
  await page.waitForSelector('#rlocal'); await axe('expense with receipt');
  await page.waitForFunction(() => /Done|could not find/i.test(document.querySelector('#rstat')?.textContent || ''), null, { timeout: 90000 });
  assert.match(await page.locator('#rstat').innerText(), /Done/); assert.equal(await page.inputValue('#ef [name=amount]'), '23.45'); assert.match(await page.inputValue('#ef [name=date]'), /2026-12-25/); assert.match(await page.inputValue('#ef [name=description]'), /SUPER MARKET/i);
  await page.click("#rpersonal"); await page.fill("#answer", "{\"amount_cents\":-1}"); await page.click("#review");
  assert.equal(await page.isVisible("#useReading"), false);
  await page.fill("#answer", JSON.stringify({ merchant: "SUPER MARKET", amount_cents: 2345 })); await page.click("#review");
  await page.click("#useReading"); assert.equal(await page.inputValue("#ef [name=amount]"), "23.45");

  await page.click('#ef button.grow'); await page.waitForSelector('#list >> text=SUPER MARKET');
  const d = await apiAs('ana', (r) => r.get('/api/groups/1/data').then((x) => x.json())); const e = d.expenses.find((x) => /SUPER/i.test(x.description)); assert.ok(e.receipt_id);
  assert.equal((await apiAs('ana', (r) => r.get(`/api/receipts/${e.receipt_id}`))).status(), 200);
});

test('receipt captured OFFLINE is queued and uploaded when the connection returns', async () => {
  await ctx.setOffline(true); await page.click('#add'); await page.fill('#ef [name=description]', 'Offline ticket'); await page.fill('#ef [name=amount]', '5');
  const b64 = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 200; c.height = 100; c.getContext('2d').fillRect(0, 0, 200, 100); return c.toDataURL('image/png').split(',')[1]; });
  await page.setInputFiles('#rfile', { name: 'r.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') }); await page.waitForSelector('#rlocal');
  await page.click('#ef button.grow'); await page.waitForSelector('#list >> text=Offline ticket'); await netbarMatches(/waiting/);
  await ctx.setOffline(false); await page.waitForFunction(() => document.querySelector('#netbar')?.hidden, null, { timeout: 25000 });
  const d = await apiAs('ana', (r) => r.get('/api/groups/1/data').then((x) => x.json())); assert.ok(d.expenses.find((x) => x.description === 'Offline ticket').receipt_id);
});

test('the assistant proposes a draft over MCP and the person confirms it in the app', async () => {
  const tok = await page.evaluate(() => fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'botesplit' }, body: JSON.stringify({ name: 'e2e', scope: 'read_drafts' }) }).then((r) => r.json())).then((r) => r.token);
  const d0 = await apiAs('ana', (r) => r.get('/api/groups/1/data').then((x) => x.json()));
  const res = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_expense_draft', arguments: { group_id: 1, description: 'Cafe Central', amount: 12.5, date: '2026-12-03', category: 'food', paid_by_member_id: d0.me } } }) }).then((r) => r.json());
  assert.ok(!res.result.isError, JSON.stringify(res));
  await page.reload(); await page.waitForSelector('[data-draft]'); await axe('drafts banner'); await page.click('[data-draft]');
  assert.equal(await page.inputValue('#ef [name=description]'), 'Cafe Central'); assert.equal(await page.inputValue('#ef [name=amount]'), '12.50'); await page.click('#ef button.grow');
  await page.waitForSelector('#list >> text=Cafe Central'); assert.equal(await page.locator('[data-draft]').count(), 0);
});

test('communities: create one, a group inside it takes the currency of where I am, and the page is accessible', async () => {
  await page.evaluate(() => { location.hash = '#/'; }); await page.waitForSelector('#newc'); await page.click('#newc'); await page.fill('.modal [name=name]', 'Friends'); await page.click('.modal button.block');
  await page.waitForURL(/#\/c\/\d+/); await page.waitForSelector('#ng'); await axe('community');
  await page.click('#ng'); assert.equal(await page.inputValue('.modal [name=currency]'), 'EUR'); // time zone Europe/Madrid → euro
  await page.check('[name=mode][value=group]');
  await page.fill('.modal [name=name]', 'Weekend'); await page.click('.modal button.block'); await page.waitForURL(/#\/g\/\d+/); await page.waitForSelector('text=Weekend');
  assert.equal(await page.locator('[data-tab=fund]').count(), 0); await page.waitForSelector('#list');
  await page.evaluate(() => { location.hash = '#/'; }); await page.waitForSelector('a.card >> text=Friends');
  for (const tab of ['balances', 'payments', 'people']) { await page.locator('a.card', { hasText: 'Friends' }).click(); await page.click(`[data-tab=${tab}]`); await axe(`community ${tab}`); await page.goBack(); }
});

test('connecting an assistant app: consent screen, accessible, and the code goes back to the app', async () => {
  const cb = 'https://assistant.example/callback'; const reg = await (await fetch(`${BASE}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Test Assistant', redirect_uris: [cb] }) })).json();
  const challenge = Buffer.from(await crypto.subtle.digest('SHA-256', Buffer.from('a'.repeat(64)))).toString('base64url');
  await page.route('https://assistant.example/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<p>assistant</p>' }));
  await page.goto(`${BASE}/oauth/authorize?${new URLSearchParams({ client_id: reg.client_id, redirect_uri: cb, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 'st1' })}`);
  await page.waitForSelector('#ok'); assert.match(await page.locator('main').innerText(), /Test Assistant wants to connect/); await axe('assistant consent');
  await page.click('#ok'); await page.waitForURL(/assistant\.example\/callback\?code=.+&state=st1/);
  await page.goto(`${BASE}/#/profile`); await page.waitForSelector('text=Test Assistant'); await axe('profile with a connected app');
  await page.unroute('https://assistant.example/**');
});

test('profile, administration and alerts: accessible; signing out wipes local data', async () => {
  await page.goto(`${BASE}/#/profile`); await page.waitForSelector('#pf'); await axe('profile');
  await page.goto(`${BASE}/#/admin`); await page.waitForSelector('.admin-banner');
  for (const tab of ['overview', 'groups', 'users', 'settings', 'payments', 'receipts', 'federated', 'audit']) { await page.click(`[data-t=${tab}]`); await page.waitForTimeout(300); await axe(`admin ${tab}`); }
  await page.goto(`${BASE}/#/notifications`); await page.waitForSelector('.nav'); await axe('alerts');
  await page.goto(`${BASE}/#/profile`); await page.click('#logout'); await page.waitForSelector('#f');
  const left = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('botesplit-local'); r.onsuccess = () => { const t = r.result.transaction('kv'); const q = t.objectStore('kv').count(); q.onsuccess = () => res(q.result); }; }));
  assert.equal(left, 0, 'IndexedDB empty after signing out');
  assert.deepEqual(jsErrors, [], 'no JS errors during the whole session');
});
