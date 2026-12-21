import { startReview, checkReview } from '../services/receipt-review.js';
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db/index.js';
import { config } from '../config.js';
import { bad } from '../lib/errors.js';
import { parse, z } from '../lib/validate.js';
import { requireUser } from '../services/auth.js';
import { saveReceipt, openReceipt } from '../services/receipts.js';
import { listDrafts, deleteDraft } from '../services/drafts.js';
import { extractReceipt, aiConfig } from '../services/ai.js';
import { myMember } from '../services/groups.js';

export default async function receiptRoutes(app) {
  app.post("/api/receipt-review", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req) => {
    const user = requireUser(req);
    const { id, grant } = parse(z.object({ id: z.number().int().positive(), grant: z.number().int().positive() }), req.body);
    return startReview(user, id, grant);
  });
  app.post("/api/receipt-review/check", async (req) => checkReview(requireUser(req), req.body?.code, req.body?.cancel === true));
  // Raw image bodies (JPEG/PNG/WebP). The real type is verified from the bytes in saveReceipt().
  app.addContentTypeParser(['image/jpeg', 'image/png', 'image/webp'], { parseAs: 'buffer', bodyLimit: config.receiptMaxBytes }, (req, body, done) => done(null, body));

  app.post('/api/groups/:id/receipts', { bodyLimit: config.receiptMaxBytes, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const u = requireUser(req);
    const cid = req.headers['x-client-id'] ? parse(z.string().uuid(), req.headers['x-client-id']) : null;
    const r = saveReceipt(u, Number(req.params.id), req.body, cid);
    return { id: r.id };
  });

  app.get('/api/receipts/:id', async (req, reply) => {
    const u = requireUser(req); const r = openReceipt(u, Number(req.params.id));
    // User-supplied content: served as an inert image (sandboxed, no sniffing, private cache).
    return reply.header('content-type', r.mime).header('content-disposition', 'inline').header('content-security-policy', "default-src 'none'; sandbox")
      .header('cache-control', 'private, max-age=3600').header('content-length', r.size).send(fs.createReadStream(r.file));
  });

  // Optional AI reading of a stored receipt (admin must enable a provider; images go to that provider only on this explicit request)
  app.post('/api/receipts/:id/extract', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const u = requireUser(req); const r = openReceipt(u, Number(req.params.id));
    return extractReceipt(r);
  });

  app.get('/api/drafts', async (req) => listDrafts(requireUser(req), req.query.group_id ? Number(req.query.group_id) : null));
  app.delete('/api/drafts/:id', async (req) => { deleteDraft(requireUser(req), Number(req.params.id)); return { ok: true }; });

  // Which OCR language models this server ships/hosts (the browser reads receipts locally with these)
  app.get('/api/ocr/languages', async (req) => {
    requireUser(req);
    const list = new Set();
    for (const d of [path.join(config.dataDir, 'ocr', 'lang'), path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'public', 'vendor', 'tesseract', 'lang')]) {
      try { for (const f of fs.readdirSync(d)) { const m = f.match(/^([a-z_]+)\.traineddata\.gz$/); if (m) list.add(m[1]); } } catch { /* directory not present */ }
    }
    return { languages: [...list].sort(), ai: !!aiConfig().enabled };
  });
  void db; void bad; void myMember;
}
