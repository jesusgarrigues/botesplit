import * as client from 'openid-client';
import { db } from '../db/index.js';
import { decryptSecret } from '../lib/crypto.js';
import { notFound } from '../lib/errors.js';
import { createSession, registrationOpen, userCount } from '../services/auth.js';
import { insertUser } from '../services/accounts.js';
import { audit } from '../services/audit.js';
import { saveChallenge, takeChallenge, origin } from './passkeys.js';

const cache = new Map();
export const clearOidcCache = () => cache.clear();
async function discover(p) {
  const key = `${p.id}|${p.issuer}|${p.client_id}|${p.client_secret_enc}`;
  if (!cache.has(key)) {
    const secret = decryptSecret(p.client_secret_enc);
    const opts = p.issuer.startsWith('http://') ? { execute: [client.allowInsecureRequests] } : undefined; // http only for development / internal networks
    cache.set(key, await client.discovery(new URL(p.issuer), p.client_id, secret || undefined, secret ? undefined : client.None(), opts));
  }
  return cache.get(key);
}
const provider = (slug) => { const p = db.prepare('SELECT * FROM oidc_providers WHERE slug=? AND enabled=1').get(slug); if (!p) throw notFound('Provider not available'); return p; };

export default async function oidcRoutes(app) {
  const lim = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };
  // Flujo «authorization code» con PKCE (S256), `state` y `nonce`.
  app.get('/auth/oidc/:slug/login', lim, async (req, reply) => {
    const p = provider(req.params.slug); const cfg = await discover(p);
    const verifier = client.randomPKCECodeVerifier(); const state = client.randomState(); const nonce = client.randomNonce();
    saveChallenge(`oidc:${state}`, { verifier, nonce, slug: p.slug });
    const url = client.buildAuthorizationUrl(cfg, { redirect_uri: `${origin(req)}/auth/oidc/${p.slug}/callback`, scope: p.scopes, state, nonce, code_challenge: await client.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256' });
    return reply.redirect(url.href);
  });

  app.get('/auth/oidc/:slug/callback', lim, async (req, reply) => {
    const fail = (m) => reply.redirect(`/#/login?error=${encodeURIComponent(m)}`);
    try {
      const p = provider(req.params.slug); const cfg = await discover(p);
      const ch = takeChallenge(`oidc:${String(req.query.state)}`);
      if (ch.slug !== p.slug) return fail('Invalid sign-in response');
      const tokens = await client.authorizationCodeGrant(cfg, new URL(`${origin(req)}${req.raw.url}`), { pkceCodeVerifier: ch.verifier, expectedState: String(req.query.state), expectedNonce: ch.nonce });
      const claims = tokens.claims(); const sub = claims.sub;
      let user; const ident = db.prepare('SELECT user_id FROM identities WHERE provider_id=? AND subject=?').get(p.id, sub);
      if (ident) user = db.prepare('SELECT * FROM users WHERE id=?').get(ident.user_id);
      else {
        let info = claims;
        if (!claims.email && tokens.access_token) info = { ...claims, ...(await client.fetchUserInfo(cfg, tokens.access_token, sub).catch(() => ({}))) };
        const verified = info.email && info.email_verified === true ? String(info.email).toLowerCase() : null; // only verified emails are trusted
        if (p.link_by_email && verified) user = db.prepare('SELECT * FROM users WHERE lower(email)=? AND email_verified=1').get(verified);
        if (!user) {
          const first = userCount() === 0;
          if (!p.auto_register || (!first && !registrationOpen())) return fail('There is no linked account and automatic registration is not allowed');
          let base = String(info.preferred_username || (verified ? verified.split('@')[0] : '') || `user${sub.slice(0, 6)}`).replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 28) || 'usuario';
          if (base.length < 3) base += '___';
          let name = base; let n = 1; while (db.prepare('SELECT 1 FROM users WHERE username=?').get(name)) name = `${base}${++n}`;
          user = await insertUser({ username: name, password: null, display_name: String(info.name || name).slice(0, 60), email: verified, email_verified: !!verified });
        }
        db.prepare('INSERT OR IGNORE INTO identities(provider_id,subject,user_id) VALUES(?,?,?)').run(p.id, sub, user.id);
      }
      if (!user || user.disabled) return fail('Account disabled');
      createSession(reply, req, user.id); audit('login.oidc', { req, user, detail: p.slug });
      return reply.redirect('/');
    } catch (e) { req.log.warn({ err: e.message }, 'oidc callback'); audit('login.fail', { req, detail: `oidc:${req.params.slug}` }); return fail('Could not complete the federated sign-in'); }
  });
}
