// E2E con Chrome real (playwright-core). Variables: CHROME_PATH (por defecto, el Chrome del sistema), E2E_PORT.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const PORT = Number(process.env.E2E_PORT) || 3199; const BASE = `http://localhost:${PORT}`;
const PW = 'una-clave-larga-y-unica-77';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'escote-e2e-'));
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), LOG_LEVEL: 'warn' }, stdio: 'inherit' });
for (let i = 0; i < 50; i++) { try { if ((await fetch(`${BASE}/healthz`)).ok) break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, bypassCSP: true, locale: 'es-ES', timezoneId: 'Europe/Madrid' }); // bypassCSP solo para inyectar axe en el test
const page = await ctx.newPage(); const jsErrors = [];
page.on('pageerror', (e) => jsErrors.push(e.message));
test.after(async () => { await browser.close(); server.kill(); });

const apiAs = async (user, fn) => { // sesión independiente por API (otra «persona/dispositivo»)
  const req = await (await import('playwright-core')).request.newContext({ baseURL: BASE, extraHTTPHeaders: { 'x-requested-with': 'escote' } });
  await req.post('/api/login', { data: { username: user, password: PW } }); try { return await fn(req); } finally { await req.dispose(); }
};
const netbarMatches = (re) => page.waitForFunction((src) => new RegExp(src).test(document.querySelector('#netbar')?.innerText || ''), re.source, { timeout: 10000 });
const amountOf = async (txt) => page.locator('#list .item', { hasText: txt });
async function axe(name) {
  await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' });
  const r = await page.evaluate(() => globalThis.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] }));
  const v = r.violations.map((x) => `${x.id} (${x.impact}): ${x.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`);
  assert.deepEqual(v, [], `Accesibilidad en «${name}»`);
}

test('registro y alta de grupo (online)', async () => {
  await page.goto(BASE); await page.waitForSelector('#f'); await axe('registro');
  await page.fill('[name=username]', 'ana'); await page.fill('[name=display_name]', 'Ana'); await page.fill('[name=password]', PW); await page.click('#f button');
  await page.waitForSelector('.nav'); await axe('lista de grupos vacía');
  await page.click('#new'); await page.fill('.modal [name=name]', 'Viaje'); await axe('modal nuevo grupo'); await page.click('.modal button.block');
  await page.waitForSelector('#add');
  await page.click('[data-tab=miembros]'); await page.click('#ghost'); await page.fill('.modal [name=name]', 'Luis'); await page.click('.modal button.block'); await page.waitForSelector('text=Luis');
  await page.click('[data-tab=gastos]'); await page.click('#add'); await axe('modal nuevo gasto');
  await page.fill('#ef [name=description]', 'Cena'); await page.fill('#ef [name=amount]', '60'); await page.click('#ef button.grow'); await page.waitForSelector('#list >> text=Cena');
  await page.click('[data-tab=saldos]'); await axe('saldos'); await page.click('[data-tab=fondo]'); await axe('fondo'); await page.click('[data-tab=resumen]'); await axe('resumen'); await page.click('[data-tab=miembros]'); await axe('miembros'); await page.click('[data-tab=gastos]');
});

test('la app se instala y arranca SIN conexión desde el Service Worker', async () => {
  await page.evaluate(() => navigator.serviceWorker.ready); await page.reload(); await page.waitForFunction(() => navigator.serviceWorker.controller);
  await ctx.setOffline(true); await page.reload(); await page.waitForSelector('.nav', { timeout: 10000 }); await page.evaluate(() => { location.hash = '#/'; });
  await page.waitForFunction(() => document.querySelector('#netbar') && !document.querySelector('#netbar').hidden);
  await netbarMatches(/Sin conexión/);
  await page.locator('a.item', { hasText: 'Viaje' }).click(); await page.waitForSelector('#list >> text=Cena'); // datos guardados
  assert.match(await page.locator('main').innerText(), /datos guardados/);
});

test('offline: añadir, editar, borrar y usar el fondo; saldos estimados al instante', async () => {
  await page.click('#add'); await page.fill('#ef [name=description]', 'Taxi'); await page.fill('#ef [name=amount]', '20'); await page.click('#ef button.grow');
  await page.waitForSelector('#list >> text=Taxi'); assert.match(await (await amountOf('Taxi')).innerText(), /pendiente/);
  await netbarMatches(/1 cambio pendiente/);
  // editar el gasto aún no sincronizado (se fusiona con el alta)
  await (await amountOf('Taxi')).click(); await page.fill('#ef [name=amount]', '30'); await page.click('#ef button.grow'); await page.waitForSelector('#list >> text=30,00');
  await netbarMatches(/1 cambio pendiente/); // sigue siendo UNA operación
  // fondo y saldos estimados
  await page.click('[data-tab=fondo]'); await page.click('#dep'); await page.fill('.modal [name=amount]', '100'); await page.click('.modal button.block'); await page.waitForSelector('text=pendiente');
  await netbarMatches(/2 cambios pendientes/);
  await page.click('[data-tab=saldos]'); assert.match(await page.locator('main').innerText(), /estimados/);
  // borrar un gasto del servidor
  await page.click('[data-tab=gastos]'); await (await amountOf('Cena')).click(); await page.click('#del'); await page.click('.modal [data-yes]');
  await netbarMatches(/3 cambios pendientes/);
  // acciones que necesitan internet se rechazan con un mensaje claro
  await page.click('[data-tab=miembros]'); await page.click('#ghost'); await page.fill('.modal [name=name]', 'Zoe'); await page.click('.modal button.block');
  await page.waitForSelector('.toast.err'); assert.match(await page.locator('.toast.err').first().innerText(), /necesita internet/); await page.keyboard.press('Escape');
  await axe('modo offline con pendientes');
});

test('al volver la red se sincroniza solo, sin duplicados', async () => {
  await ctx.setOffline(false);
  await page.waitForFunction(() => document.querySelector('#netbar')?.hidden, null, { timeout: 25000 });
  await page.click('[data-tab=gastos]'); await page.waitForSelector('#list >> text=Taxi');
  assert.equal(await page.locator('#list .item').count(), 1); // Cena borrada, Taxi creado (una sola vez)
  assert.doesNotMatch(await page.locator('#list').innerText(), /pendiente/);
  const d = await apiAs('ana', (r) => r.get('/api/groups/1/data').then((x) => x.json())); assert.deepEqual(d.expenses.map((e) => [e.description, e.amount]), [['Taxi', 3000]]); assert.equal(d.pool_moves.length, 1);
});

test('corte de red A MITAD de la sincronización: el reintento no duplica (idempotencia)', async () => {
  let cut = true;
  await page.route('**/api/sync', async (route) => { try { if (cut) { cut = false; await route.fetch(); await route.abort('connectionfailed'); } else await route.continue(); } catch { /* ruta ya resuelta */ } }); // el servidor procesa, el cliente nunca ve la respuesta
  await page.click('#add'); await page.fill('#ef [name=description]', 'Peaje'); await page.fill('#ef [name=amount]', '12'); await page.click('#ef button.grow');
  await page.waitForFunction(() => document.querySelector('#netbar') && !document.querySelector('#netbar').hidden); // quedó pendiente (la respuesta se perdió)
  await page.unroute('**/api/sync'); await page.evaluate(() => dispatchEvent(new Event('online')));
  await page.waitForFunction(() => document.querySelector('#netbar')?.hidden, null, { timeout: 25000 });
  const d = await apiAs('ana', (r) => r.get('/api/groups/1/data').then((x) => x.json())); assert.equal(d.expenses.filter((e) => e.description === 'Peaje').length, 1);
});

test('conflicto: edito sin conexión un gasto que otra persona cambió → revisión guiada', async () => {
  await page.reload(); await page.waitForSelector('#list >> text=Taxi');
  await ctx.setOffline(true);
  await (await amountOf('Taxi')).click(); await page.fill('#ef [name=description]', 'Taxi aeropuerto'); await page.click('#ef button.grow'); await page.waitForSelector('#list >> text=Taxi aeropuerto');
  // mientras tanto, otro dispositivo modifica el mismo gasto
  await apiAs('ana', async (r) => { const d = await (await r.get('/api/groups/1/data')).json(); const e = d.expenses.find((x) => x.description === 'Taxi');
    const res = await r.post('/api/sync', { data: { ops: [{ client_id: crypto.randomUUID(), type: 'expense.update', target_id: e.id, base_version: e.version, payload: { description: 'Taxi (otro)', amount: 3000, from_pool: false, paid_by: e.paid_by, category: 'transporte', split_type: 'equal', date: e.date, notes: '', parts: e.shares.map((s) => ({ member_id: s.member_id, value: 1 })) } }] } }); assert.equal((await res.json()).results[0].status, 'ok'); });
  await ctx.setOffline(false);
  await page.waitForSelector('#nb-rev', { timeout: 25000 }); await axe('banner de conflicto');
  await page.click('#nb-rev'); await page.waitForSelector('.modal >> text=Alguien modificó este gasto'); await axe('revisión de conflictos');
  await page.click('.modal [data-act=force]'); await page.waitForSelector('#netbar[hidden]', { state: 'attached', timeout: 15000 });
  const d = await apiAs('ana', (r) => r.get('/api/groups/1/data').then((x) => x.json())); assert.ok(d.expenses.some((e) => e.description === 'Taxi aeropuerto'));
});

test('perfil, administración y avisos: accesibles; cerrar sesión borra los datos locales', async () => {
  await page.goto(`${BASE}/#/perfil`); await page.waitForSelector('#pf'); await axe('perfil');
  await page.goto(`${BASE}/#/admin`); await page.waitForSelector('.admin-banner'); await axe('admin resumen');
  for (const t of ['grupos', 'usuarios', 'ajustes', 'federado', 'auditoria']) { await page.click(`[data-t=${t}]`); await page.waitForTimeout(300); await axe(`admin ${t}`); }
  await page.goto(`${BASE}/#/avisos`); await page.waitForSelector('.nav'); await axe('avisos');
  await page.goto(`${BASE}/#/perfil`); await page.click('#logout'); await page.waitForSelector('#f');
  const left = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('escote-local'); r.onsuccess = () => { const t = r.result.transaction('kv'); const q = t.objectStore('kv').count(); q.onsuccess = () => res(q.result); }; }));
  assert.equal(left, 0, 'IndexedDB vacía tras cerrar sesión');
  assert.deepEqual(jsErrors, [], 'sin errores JS en toda la sesión');
});
