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
import authRoutes from './routes/auth.js';
import passkeyRoutes from './routes/passkeys.js';
import oidcRoutes from './routes/oidc.js';
import meRoutes from './routes/me.js';
import groupRoutes from './routes/groups.js';
import adminRoutes from './routes/admin.js';
import mcpRoutes from './routes/mcp.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function buildApp({ logger = { level: config.logLevel } } = {}) {
  const app = Fastify({
    logger: logger && { ...logger, redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'] },
    trustProxy: config.trustProxy, bodyLimit: 128 * 1024, // los POST del libro llevan su propio límite
  });

  // JSON vacío permitido (p. ej. POST /api/logout sin datos)
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    if (!body) return done(null, {});
    try { done(null, JSON.parse(body)); } catch { const e = new Error('JSON no válido'); e.statusCode = 400; done(e); }
  });
  app.setErrorHandler((e, req, reply) => {
    if (e instanceof HttpError) return reply.code(e.status).send({ error: e.message });
    if (e.statusCode === 429) return reply.code(429).send({ error: 'Demasiadas peticiones. Espera un momento.' });
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: 'Petición no válida' });
    req.log.error(e); reply.code(500).send({ error: 'Error interno' }); // sin detalles internos al cliente
  });

  // Cabeceras de seguridad (OWASP Secure Headers): CSP estricta sin scripts en línea, sin iframes, HSTS en HTTPS.
  await app.register(helmet, {
    contentSecurityPolicy: { useDefaults: false, directives: {
      'default-src': ["'self'"], 'script-src': ["'self'"], 'style-src': ["'self'", "'unsafe-inline'"], 'img-src': ["'self'", 'data:'], 'connect-src': ["'self'"],
      'manifest-src': ["'self'"], 'worker-src': ["'self'"], 'object-src': ["'none'"], 'base-uri': ["'none'"], 'form-action': ["'self'"], 'frame-ancestors': ["'none'"],
    } },
    hsts: isSecureDeployment ? { maxAge: 63072000, includeSubDomains: true } : false,
    referrerPolicy: { policy: 'no-referrer' }, crossOriginEmbedderPolicy: false,
  });
  app.addHook('onSend', async (req, reply) => {
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(), publickey-credentials-get=(self), publickey-credentials-create=(self)');
    if (req.url.startsWith('/api/') || req.url.startsWith('/mcp') || req.url.startsWith('/auth/')) reply.header('cache-control', 'no-store');
  });
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });

  await app.register(authRoutes); await app.register(passkeyRoutes); await app.register(oidcRoutes);
  await app.register(meRoutes); await app.register(groupRoutes); await app.register(adminRoutes); await app.register(mcpRoutes);

  // Service Worker con versión = hash del contenido de public/ y shared/: cada cambio de la app invalida la caché offline.
  const files = (d) => fs.readdirSync(path.join(root, d), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name)).sort();
  const build = crypto.createHash('sha256'); for (const f of [...files('public'), ...files('shared')]) build.update(fs.readFileSync(f));
  const swSource = fs.readFileSync(path.join(root, 'public', 'sw.js'), 'utf8').replace('__BUILD__', build.digest('hex').slice(0, 12));
  app.get('/sw.js', async (req, reply) => reply.type('application/javascript; charset=utf-8').header('cache-control', 'no-cache').send(swSource));

  const noCache = (res, p) => { if (/(sw\.js|index\.html|\.webmanifest)$/.test(p)) res.header('cache-control', 'no-cache'); };
  await app.register(fstatic, { root: path.join(root, 'public'), setHeaders: noCache });
  await app.register(fstatic, { root: path.join(root, 'shared'), prefix: '/shared/', decorateReply: false, setHeaders: noCache }); // mismo módulo financiero en el navegador
  app.setNotFoundHandler((req, reply) => (/^\/(api|mcp|auth|\.well-known)\b/.test(req.url) ? reply.code(404).send({ error: 'No encontrado' }) : reply.sendFile('index.html')));
  return app;
}
