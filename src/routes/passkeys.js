import { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } from '@simplewebauthn/server';
import { db, getSetting } from '../db/index.js';
import { config } from '../config.js';
import { rand } from '../lib/crypto.js';
import { HttpError, bad } from '../lib/errors.js';
import { parse, z, text } from '../lib/validate.js';
import { createSession, requireUser, publicUser, throttle } from '../services/auth.js';
import { audit } from '../services/audit.js';

const origin = (req) => config.appUrl || `${req.protocol}://${(config.trustProxy && req.headers['x-forwarded-host']) || req.headers.host}`;
const rp = (req) => { const o = origin(req); return { origin: o, id: new URL(o).hostname, name: getSetting('app_name', 'Escote') }; };

export function saveChallenge(key, value) {
  db.prepare('DELETE FROM challenges WHERE expires_at<?').run(Date.now());
  db.prepare('INSERT OR REPLACE INTO challenges(key,value,expires_at) VALUES(?,?,?)').run(key, JSON.stringify(value), Date.now() + 5 * 60e3);
}
export function takeChallenge(key) { // un solo uso
  const r = db.prepare('SELECT value,expires_at FROM challenges WHERE key=?').get(key);
  db.prepare('DELETE FROM challenges WHERE key=?').run(key);
  if (!r || r.expires_at < Date.now()) throw bad('La verificación ha caducado, inténtalo de nuevo');
  return JSON.parse(r.value);
}
export { origin };

export default async function passkeyRoutes(app) {
  const lim = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };

  app.post('/api/passkey/register/options', lim, async (req) => {
    const u = requireUser(req); const r = rp(req);
    if (db.prepare('SELECT COUNT(*) n FROM passkeys WHERE user_id=?').get(u.id).n >= 10) throw bad('Máximo 10 claves de acceso');
    const existing = db.prepare('SELECT id,transports FROM passkeys WHERE user_id=?').all(u.id);
    const opts = await generateRegistrationOptions({
      rpName: r.name, rpID: r.id, userName: u.username, userDisplayName: u.display_name, userID: new TextEncoder().encode(String(u.id)), attestationType: 'none',
      excludeCredentials: existing.map((c) => ({ id: c.id, transports: c.transports ? JSON.parse(c.transports) : undefined })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    saveChallenge(`reg:${u.id}`, opts.challenge); return opts;
  });
  app.post('/api/passkey/register/verify', lim, async (req) => {
    const u = requireUser(req); const r = rp(req);
    const b = parse(z.object({ response: z.record(z.string(), z.unknown()), name: text(60).default('') }), req.body);
    const v = await verifyRegistrationResponse({ response: b.response, expectedChallenge: takeChallenge(`reg:${u.id}`), expectedOrigin: r.origin, expectedRPID: r.id, requireUserVerification: true })
      .catch(() => { throw bad('No se pudo verificar la clave'); });
    if (!v.verified) throw bad('No se pudo verificar la clave');
    const c = v.registrationInfo.credential;
    db.prepare('INSERT INTO passkeys(id,user_id,public_key,counter,transports,name) VALUES(?,?,?,?,?,?)').run(c.id, u.id, Buffer.from(c.publicKey), c.counter, JSON.stringify(c.transports || []), b.name || 'Este dispositivo');
    audit('passkey.add', { req, user: u }); return { ok: true };
  });
  app.post('/api/passkey/login/options', lim, async (req) => {
    const r = rp(req); const opts = await generateAuthenticationOptions({ rpID: r.id, userVerification: 'required' });
    const cid = rand(16); saveChallenge(`auth:${cid}`, opts.challenge); return { options: opts, cid };
  });
  app.post('/api/passkey/login/verify', lim, async (req, reply) => {
    const r = rp(req); throttle(`pk|${req.ip}`, 30);
    const b = parse(z.object({ cid: z.string().max(64), response: z.object({ id: z.string() }).passthrough() }), req.body);
    const expectedChallenge = takeChallenge(`auth:${b.cid}`);
    const pk = db.prepare('SELECT * FROM passkeys WHERE id=?').get(b.response.id);
    if (!pk) throw new HttpError(401, 'Clave no reconocida');
    const v = await verifyAuthenticationResponse({ response: b.response, expectedChallenge, expectedOrigin: r.origin, expectedRPID: r.id, requireUserVerification: true,
      credential: { id: pk.id, publicKey: new Uint8Array(pk.public_key), counter: pk.counter, transports: pk.transports ? JSON.parse(pk.transports) : undefined } })
      .catch(() => { audit('login.fail', { req, detail: 'passkey' }); throw new HttpError(401, 'Verificación fallida'); });
    if (!v.verified) throw new HttpError(401, 'Verificación fallida');
    db.prepare('UPDATE passkeys SET counter=? WHERE id=?').run(v.authenticationInfo.newCounter, pk.id);
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(pk.user_id);
    if (!u || u.disabled) throw new HttpError(401, 'Cuenta desactivada');
    createSession(reply, req, u.id); audit('login.passkey', { req, user: u }); return publicUser(u);
  });
  app.get('/api/passkeys', async (req) => db.prepare('SELECT id,name,created_at FROM passkeys WHERE user_id=?').all(requireUser(req).id));
  app.delete('/api/passkeys/:id', async (req) => { const u = requireUser(req); db.prepare('DELETE FROM passkeys WHERE id=? AND user_id=?').run(req.params.id, u.id); audit('passkey.remove', { req, user: u }); return { ok: true }; });
}
