import { requireUser } from '../services/auth.js';
import { startConfirmation, validSignature, receive } from '../services/whatsapp.js';

export default async function whatsappRoutes(app) {
  app.post('/api/me/phone/whatsapp', async (req) => startConfirmation(requireUser(req)));

  await app.register(async (hook) => {
    hook.removeContentTypeParser('application/json');
    hook.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, body, done) => done(null, body)); // the signature covers the raw bytes
    hook.post('/webhooks/whatsapp', { bodyLimit: 2 * 1024 * 1024 }, async (req, reply) => {
      if (!Buffer.isBuffer(req.body) || !validSignature(req.body, req.headers['x-webhook-hmac'])) return reply.code(401).send({ error: 'Invalid signature' });
      let event; try { event = JSON.parse(req.body); } catch { return reply.code(400).send({ error: 'Invalid JSON' }); }
      receive(event);
      return { ok: true }; // same answer for every signed message
    });
  });
}
