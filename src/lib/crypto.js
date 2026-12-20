import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { config } from '../config.js';

const scrypt = promisify(crypto.scrypt);
export const rand = (n = 32) => crypto.randomBytes(n).toString('base64url');
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const safeEqual = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

// OWASP Password Storage Cheat Sheet: scrypt con N=2^15, r=8, p=3 (≈32 MiB por hash).
const PARAMS = { N: 32768, r: 8, p: 3 };
const maxmem = 128 * 1024 * 1024;

export async function hashPassword(password, params = PARAMS) {
  const salt = crypto.randomBytes(16);
  const h = await scrypt(password.normalize('NFKC'), salt, 64, { ...params, maxmem });
  return `s2$${params.N}$${params.r}$${params.p}$${salt.toString('base64')}$${h.toString('base64')}`;
}
export async function verifyPassword(password, stored) {
  const [v, N, r, p, s, h] = String(stored || '').split('$');
  if (v !== 's2') return false;
  const expected = Buffer.from(h, 'base64');
  const got = await scrypt(password.normalize('NFKC'), Buffer.from(s, 'base64'), expected.length, { N: +N, r: +r, p: +p, maxmem });
  return crypto.timingSafeEqual(expected, got);
}
export const needsRehash = (stored) => !String(stored).startsWith(`s2$${PARAMS.N}$${PARAMS.r}$${PARAMS.p}$`);
// Hash ficticio para igualar el tiempo de respuesta cuando el usuario no existe (evita enumeración por tiempo).
let dummy; export const dummyVerify = async (pw) => { dummy ||= await hashPassword('dummy-password'); await verifyPassword(pw, dummy); };

// ---- Cifrado de secretos en reposo (secretos de proveedores OIDC) con AES-256-GCM ----
let key;
function secretKey() {
  if (key) return key;
  if (config.secretKey) { key = Buffer.from(config.secretKey, 'base64'); if (key.length !== 32) throw new Error('ESCOTE_SECRET_KEY debe ser de 32 bytes en base64'); return key; }
  fs.mkdirSync(config.dataDir, { recursive: true });
  const f = path.join(config.dataDir, 'secret.key');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('base64'), { mode: 0o600 });
  key = Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'base64');
  return key;
}
export function encryptSecret(plain) {
  if (!plain) return '';
  const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', secretKey(), iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${ct.toString('base64')}`;
}
export function decryptSecret(enc) {
  if (!enc) return '';
  const [v, iv, tag, ct] = enc.split(':'); if (v !== 'v1') throw new Error('Formato de secreto desconocido');
  const d = crypto.createDecipheriv('aes-256-gcm', secretKey(), Buffer.from(iv, 'base64')); d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
}
