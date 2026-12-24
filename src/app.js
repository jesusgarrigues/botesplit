import Fastify from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fstatic from '@fastify/static';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { config, isSecureDeployment } from './config.js';
import { HttpError } from './lib/errors.js';
import { translatorFor, requestLocale } from './lib/i18n.js';
import authRoutes from './routes/auth.js';
import passkeyRoutes from './routes/passkeys.js';
import oidcRoutes from './routes/oidc.js';
import meRoutes from './routes/me.js';
import groupRoutes from './routes/groups.js';
import adminRoutes from './routes/admin.js';
import mcpRoutes from './routes/mcp.js';
import receiptRoutes from './routes/receipts.js';
import communityRoutes from './routes/communities.js';
import oauthRoutes from './routes/oauth.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function buildApp({ logger = { level: config.logLevel } } = {}) {
  const app = Fastify({
    logger: logger && { ...logger, redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'] },
    trustProxy: config.trustProxy, bodyLimit: 128 * 1024, // ledger POSTs carry their own limit
  });

  // Empty JSON bodies are allowed (e.g. POST /api/logout without data)
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    if (!body) return done(null, {});
    try { done(null, JSON.parse(body)); } catch { const e = new Error('Invalid JSON'); e.statusCode = 400; done(e); }
  });
  // OAuth token requests are form-encoded (RFC 6749)
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (req, body, done) => done(null, Object.fromEntries(new URLSearchParams(body))));
  app.setErrorHandler((e, req, reply) => {
    const { t } = translatorFor(requestLocale(req));
    if (e instanceof HttpError) return reply.code(e.status).send({ error: t(e.message, e.params) });
    if (e.statusCode === 429) return reply.code(429).send({ error: t('Too many requests. Wait a moment.') });
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: t('Invalid request') });
    req.log.error(e); reply.code(500).send({ error: t('Internal error') }); // no internal details to the client
  });

  // Security headers (OWASP Secure Headers): strict CSP without inline scripts, no framing, HSTS on HTTPS.
  // 'wasm-unsafe-eval' only allows compiling WebAssembly (needed by the local OCR); it does NOT allow eval() or inline scripts.
  await app.register(helmet, {
    contentSecurityPolicy: { useDefaults: false, directives: {
      'default-src': ["'self'"], 'script-src': ["'self'", "'wasm-unsafe-eval'"], 'style-src': ["'self'", "'unsafe-inline'"], 'img-src': ["'self'", 'data:', 'blob:'], 'connect-src': ["'self'"],
      'manifest-src': ["'self'"], 'worker-src': ["'self'"], 'object-src': ["'none'"], 'base-uri': ["'none'"], 'form-action': ["'self'"], 'frame-ancestors': ["'none'"],
    } },
    hsts: isSecureDeployment ? { maxAge: 63072000, includeSubDomains: true } : false,
    referrerPolicy: { policy: 'no-referrer' }, crossOriginEmbedderPolicy: false,
  });
  app.addHook('onSend', async (req, reply) => {
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(), publickey-credentials-get=(self), publickey-credentials-create=(self)');
    if (req.url.startsWith('/api/') || req.url.startsWith('/mcp') || req.url.startsWith('/oauth/') || req.url.startsWith('/auth/')) reply.header('cache-control', 'no-store');
  });
  // Rate limiting protects the API; static files (the app shell, language catalogs, OCR models) are never throttled.
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute', allowList: (req) => !/^\/(api|auth|mcp|oauth|\.well-known)\b/.test(req.url) });

  await app.register(authRoutes); await app.register(passkeyRoutes); await app.register(oidcRoutes);
  await app.register(meRoutes); await app.register(groupRoutes); await app.register(adminRoutes); await app.register(mcpRoutes); await app.register(receiptRoutes); await app.register(communityRoutes); await app.register(oauthRoutes);

  // Service Worker versioned by a hash of public/ + shared/: every app change invalidates the offline cache. The shell list is generated, not hand-maintained.
  const walk = (d) => fs.readdirSync(path.join(root, d), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name)).sort();
  const appFiles = [...walk('public'), ...walk('shared')].filter((f) => !f.includes(`${path.sep}vendor${path.sep}`) && !f.endsWith('sw.js'));
  const build = crypto.createHash('sha256'); for (const f of appFiles) build.update(f).update(fs.readFileSync(f));
  const rel = (f) => (f.startsWith(path.join(root, 'public')) ? f.slice(path.join(root, 'public').length) : `/shared${f.slice(path.join(root, 'shared').length)}`).split(path.sep).join('/');
  const qr = fs.readFileSync(path.join(root, 'node_modules/qrcode-generator/dist/qrcode.mjs'));
  build.update(qr);
  app.get('/qr.js', async (req, reply) => reply.type('application/javascript').send(qr));
  const shellUrls = ['/', '/qr.js', ...appFiles.map(rel).filter((u) => u !== '/index.html')];
  const swSource = fs.readFileSync(path.join(root, 'public', 'sw.js'), 'utf8').replace('__BUILD__', build.digest('hex').slice(0, 12)).replace(/const SHELL = \[[^\]]*\];[^\n]*/, `const SHELL = ${JSON.stringify(shellUrls)};`);
  app.get('/sw.js', async (req, reply) => reply.type('application/javascript; charset=utf-8').header('cache-control', 'no-cache').send(swSource));

  // OCR language models: extra ones placed by the administrator in DATA_DIR/ocr/lang win over the bundled ones.
  app.get('/vendor/tesseract/lang/:file', async (req, reply) => {
    const f = String(req.params.file); if (!/^[a-z_]+\.traineddata\.gz$/.test(f)) return reply.code(404).send({ error: 'Not found' });
    const extra = path.join(config.dataDir, 'ocr', 'lang', f);
    return fs.existsSync(extra) ? reply.header('cache-control', 'public, max-age=86400').type('application/gzip').send(fs.createReadStream(extra)) : reply.sendFile(`vendor/tesseract/lang/${f}`);
  });

  const noCache = (res, p) => { if (/(sw\.js|index\.html|\.webmanifest)$/.test(p)) res.header('cache-control', 'no-cache'); };
  await app.register(fstatic, { root: path.join(root, 'public'), setHeaders: noCache });
  await app.register(fstatic, { root: path.join(root, 'shared'), prefix: '/shared/', decorateReply: false, setHeaders: noCache }); // the same financial module in the browser
  app.setNotFoundHandler((req, reply) => (/^\/(api|mcp|auth|oauth|\.well-known)\b/.test(req.url) || /\.[a-z0-9]{1,8}(\?.*)?$/i.test(req.url) ? reply.code(404).send({ error: 'Not found' }) : reply.sendFile('index.html')));
  return app;
}
