// Debe importarse ANTES que cualquier módulo de src/: prepara una base de datos temporal aislada por fichero de test.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'escote-test-'));
process.env.LOG_LEVEL = 'silent';

let n = 10;
export async function start() {
  const { buildApp } = await import('../src/app.js');
  return buildApp({ logger: false });
}
/** Cliente HTTP con «jar» de cookies sobre app.inject (sin red). Cada cliente usa su propia IP para no compartir límites de tasa. */
export function agent(app) {
  let cookie = ''; const ip = `10.0.0.${n++}`;
  const call = async (method, url, body, headers = {}) => {
    const r = await app.inject({ method, url, payload: body === undefined ? undefined : body, remoteAddress: ip, headers: { 'x-requested-with': 'escote', cookie, ...headers } });
    const sc = r.headers['set-cookie']; if (sc) cookie = String(sc).split(';')[0].endsWith('=') ? '' : String(sc).split(';')[0];
    let json = null; try { json = r.json(); } catch { /* no JSON */ }
    return { status: r.statusCode, body: json, headers: r.headers, text: r.body };
  };
  call.get = (u, h) => call('GET', u, undefined, h); call.post = (u, b, h) => call('POST', u, b ?? {}, h);
  call.put = (u, b) => call('PUT', u, b ?? {}); call.patch = (u, b) => call('PATCH', u, b ?? {}); call.del = (u, b) => call('DELETE', u, b ?? {});
  return call;
}
export const PW = 'una-clave-larga-y-unica-77';
export const uuid = () => crypto.randomUUID();
export const op = (type, extra) => ({ client_id: uuid(), type, ...extra });
export const expense = (o = {}) => ({ description: 'Cena', amount: 3000, from_pool: false, category: 'comida', split_type: 'equal', date: '2026-12-01', notes: '', ...o });
