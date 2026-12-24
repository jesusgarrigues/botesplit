// Languages: automatic selection from the phone/browser language, manual override, right-to-left layout, accessibility in other scripts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const PORT = Number(process.env.E2E_PORT3) || 3196; const BASE = `http://localhost:${PORT}`; const PW = 'a-long-and-unique-key-77';
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { env: { ...process.env, DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'botesplit-i18n-')), PORT: String(PORT), LOG_LEVEL: 'warn' }, stdio: 'inherit' });
for (let i = 0; i < 50; i++) { try { if ((await fetch(`${BASE}/healthz`)).ok) break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
test.after(async () => { await browser.close(); server.kill(); });

const open = async (locale) => { const ctx = await browser.newContext({ locale, viewport: { width: 390, height: 800 }, bypassCSP: true }); const page = await ctx.newPage(); return { ctx, page }; };
async function axe(page, name) {
  await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' });
  const r = await page.evaluate(() => globalThis.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] }));
  assert.deepEqual(r.violations.map((x) => `${x.id}: ${x.nodes[0].target.join(' ')}`), [], `Accessibility in «${name}»`);
}
// Choosing a language redraws the screen: wait until the old picker element has been replaced
const pickLang = async (page, code) => { const old = await page.$('#lang'); await page.selectOption('#lang', code); await page.waitForFunction((el) => !el.isConnected, old); };
const attrs = (page) => page.evaluate(() => ({ lang: document.documentElement.lang, dir: document.documentElement.dir }));

test('the UI language follows the phone language (pt-BR → Portuguese) and the first administrator gets that country’s payment apps', async () => {
  const { page } = await open('pt-BR'); await page.goto(BASE); await page.waitForSelector('#f');
  assert.deepEqual(await attrs(page), { lang: 'pt', dir: 'ltr' }); assert.match(await page.locator('main').innerText(), /Crie a conta de administrador para começar/);
  await page.fill('[name=username]', 'ana'); await page.fill('[name=password]', PW); await page.click('#f button'); await page.waitForSelector('.nav');
  assert.match(await page.locator('.nav').innerText(), /Grupos/); assert.match(await page.locator('.nav').innerText(), /Perfil/);
  const me = await page.evaluate(() => fetch('/api/me').then((r) => r.json())); assert.equal(me.locale, 'pt'); assert.equal(me.locale_pref, 'auto');
  const cfg = await page.evaluate(() => fetch('/api/config').then((r) => r.json())); assert.equal(cfg.country, 'BR'); assert.ok(cfg.payment_methods.some((m) => m.id === 'pix'));
  await axe(page, 'groups (pt)');
});

test('manual language choice overrides the device language, persists across reloads, and flips the layout for Arabic', async () => {
  const { page } = await open('pt-BR'); await page.goto(BASE); await page.waitForSelector('#f');
  await page.fill('[name=username]', 'ana'); await page.fill('[name=password]', PW); await page.click('#f button'); await page.waitForSelector('.nav');
  await page.goto(`${BASE}/#/profile`); await page.waitForSelector('#pf'); await page.selectOption('[name=locale_pref]', 'ar'); await page.click('#pf button'); await page.waitForSelector('.toast');
  assert.deepEqual(await attrs(page), { lang: 'ar', dir: 'rtl' }); assert.match(await page.locator('.nav').innerText(), /المجموعات/);
  await axe(page, 'profile (ar, RTL)');
  await page.reload(); await page.waitForSelector('.nav'); assert.deepEqual(await attrs(page), { lang: 'ar', dir: 'rtl' }); // persisted in the profile
  const me = await page.evaluate(() => fetch('/api/me').then((r) => r.json())); assert.equal(me.locale_pref, 'ar'); assert.equal(me.locale, 'ar');
  await page.click('a[href="#/"]'); await page.waitForSelector('#new'); await page.click('#new'); await axe(page, 'new group dialog (ar, RTL)');
  await page.keyboard.press('Escape'); await page.goto(`${BASE}/#/profile`); await page.waitForSelector('#pf'); await page.selectOption('[name=locale_pref]', 'auto'); await page.click('#pf button'); await page.waitForSelector('.toast');
  assert.deepEqual(await attrs(page), { lang: 'pt', dir: 'ltr' }); // back to following the device
});

test('sign-in screen in Japanese: language picker available before login, accessible, and unsupported languages fall back to English', async () => {
  const ja = await open('ja-JP'); await ja.page.goto(BASE); await ja.page.waitForSelector('#f'); assert.equal((await attrs(ja.page)).lang, 'ja'); assert.match(await ja.page.locator('main').innerText(), /ログイン/);
  await axe(ja.page, 'sign-in (ja)');
  await pickLang(ja.page, 'de'); assert.match(await ja.page.locator('main').innerText(), /Anmelden/);
  const no = await open('nb-NO'); await no.page.goto(BASE); await no.page.waitForSelector('#f'); assert.equal((await attrs(no.page)).lang, 'en'); assert.match(await no.page.locator('main').innerText(), /Sign in/);
});

test('every language renders the sign-in screen without missing text or layout errors', async () => {
  const { SUPPORTED } = await import('../../shared/i18n.js'); const { page } = await open('en'); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  for (const code of SUPPORTED) {
    await page.goto(BASE); await page.waitForSelector('#f'); if (code !== 'en') await pickLang(page, code);
    const text = await page.locator('main').innerText(); assert.ok(text.length > 20, code); assert.doesNotMatch(text, /\{\w+\}/, `${code}: unreplaced placeholder`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1); assert.equal(overflow, false, `${code}: horizontal overflow`);
  }
  assert.deepEqual(errors, []);
});

test('startup recovers from unavailable or malformed configuration without clearing storage', async () => {
  const { ctx, page } = await open('es-ES');
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let attempts = 0;
  await page.route('**/api/config', (r) => {
    attempts++;
    if (attempts === 1) return r.fulfill({ status: 503, body: 'Unavailable' });
    if (attempts === 2) return r.fulfill({ status: 200, body: '<html>Unavailable</html>' });
    return r.continue();
  });
  await page.goto(BASE);
  const retry = page.getByRole('button', { name: 'Reintentar' });
  await retry.click({ timeout: 5000 });
  await retry.click({ timeout: 5000 });
  await page.waitForSelector('#f', { timeout: 5000 });
  assert.equal(attempts, 3);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('sign-in starts with localStorage blocked and without loading receipt parsing', async () => {
  const { ctx, page } = await open('es-ES');
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (req) => { if (req.url().endsWith('/receipt-parse.js') && req.resourceType() === 'script') errors.push(req.url()); });
  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', {
    get() { throw new DOMException('Access denied', 'SecurityError'); },
  }));
  await page.goto(BASE);
  await page.waitForSelector('#f', { timeout: 5000 });
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('online sign-in does not wait for IndexedDB to open', async () => {
  const { ctx, page } = await open('es-ES');
  try {
    await page.addInitScript(() => { indexedDB.open = () => ({}); });
    await page.goto(BASE);
    await page.waitForSelector('#f', { timeout: 4500 });
    assert.equal(await page.locator('.boot').count(), 0);
  } finally { await ctx.close(); }
});

test('Simplified Chinese receipt recognises the discounted amount and date online and offline', async () => {
  const { ctx, page } = await open('zh-CN');
  try {
    await page.goto(BASE);
    await page.fill('[name=username]', 'ana');
    await page.fill('[name=password]', PW);
    await page.click('#f button');
    await page.waitForSelector('.nav');
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();
    await page.waitForSelector('.nav');
    const photo = fs.readFileSync('test/e2e/fixtures/zh.png').toString('base64');
    for (const offline of [false, true]) {
      await ctx.setOffline(offline);
      const result = await page.evaluate(async encoded => {
        const { readLocally } = await import('/receipts.js');
        const { getLocale, t } = await import('/i18n.js');
        const image = new Blob([Uint8Array.from(atob(encoded), c => c.charCodeAt(0))], { type: 'image/png' });
        const { amount, date } = await readLocally(image);
        return [getLocale(), t('My AI'), amount, date];
      }, photo);
      assert.deepEqual(result, ['zh', '我的 AI', 9950, '2025-03-08']);
    }
  } finally { await ctx.close(); }
});

test('reviewed translations fit the mobile group and fund dialog in both directions', async () => {
  const { ctx, page } = await open('en');
  try {
    await page.goto(BASE);
    await page.waitForSelector('#f');
    for (const code of ['de', 'pl', 'ko', 'zh', 'ar', 'ja']) {
      const expected = JSON.parse(fs.readFileSync('shared/locales/' + code + '.json', 'utf8'));
      await page.evaluate(async lang => {
        const { setLocale } = await import('/i18n.js');
        const { state } = await import('/ui.js');
        const { newGroupModal } = await import('/views/newgroup.js');
        await setLocale(lang);
        state.user = { currency: 'EUR' };
        newGroupModal({});
      }, code);
      const dialog = page.locator('[role=dialog]');
      assert.equal(await dialog.locator('button.block').innerText(), expected['Create fund'], code);
      assert.equal(await dialog.locator('.choices b').last().innerText(), expected['Common fund'], code);
      assert.equal((await attrs(page)).dir, code === 'ar' ? 'rtl' : 'ltr');
      assert.deepEqual(await dialog.evaluate(el => [...el.querySelectorAll('.mbody, .choices, .choices label, .choices b, button.block')]
        .filter(n => n.clientWidth && n.scrollWidth > n.clientWidth + 1).map(n => n.className)), [], code);
      await page.keyboard.press('Escape');
    }
  } finally { await ctx.close(); }
});

test('password recovery shows the same second step for unknown users on a mobile screen', async () => {
  const { ctx, page } = await open('es-ES');
  try {
    await page.route('**/api/config', async route => {
      const response = await route.fetch();
      const config = await response.json();
      config.channels.email = true;
      await route.fulfill({ response, json: config });
    });
    await page.goto(BASE);
    await page.fill('#f [name=username]', 'nadie');
    await page.click('#forgot');
    assert.equal(await page.inputValue('#recovery [name=username]'), 'nadie');
    assert.equal(await page.isVisible('#recovery [name=code]'), false);
    await page.click('#recovery button');
    await page.waitForSelector('#recovery [name=code]', { timeout: 5000 });
    await axe(page, 'recovery (es)');
    await page.fill('#recovery [name=code]', '000000');
    await page.fill('#recovery [name=password]', PW);
    await page.click('#recovery button');
    await page.waitForSelector('#recovery [role=alert]:not(:empty)', { timeout: 5000 });
    await page.keyboard.press('Escape');
    assert.equal(await page.inputValue('#f [name=username]'), 'nadie');
  } finally { await ctx.close(); }
});
