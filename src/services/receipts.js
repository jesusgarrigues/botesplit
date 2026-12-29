import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db } from '../db/index.js';
import { config } from '../config.js';
import { bad, notFound } from '../lib/errors.js';
import { myMember, loadGroup } from './groups.js';

const dir = path.join(config.dataDir, 'receipts');
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

/** The real type of the file is decided by its magic bytes, never by the client-declared type or extension. */
export function sniffImage(buf) {
  if (buf.length > 12 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 12 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}
export const filePath = (id) => path.join(dir, `${Number(id)}.img`);

/** The extension a receipt gets outside the data folder, where files are named by their id alone. */
export const extensionFor = (mime) => ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' })[mime] || 'img';

/** Stores a receipt image for a group (idempotent per uploader + clientId, so a retried offline upload never duplicates). */
export function saveReceipt(user, groupId, buf, clientId = null) {
  const g = loadGroup(groupId); myMember(g.id, user);
  if (!Buffer.isBuffer(buf) || buf.length === 0) throw bad('Invalid image');
  if (buf.length > config.receiptMaxBytes) throw bad('The image is too large');
  const mime = sniffImage(buf); if (!mime) throw bad('Only JPEG, PNG or WebP images are accepted');
  if (clientId) { const ex = db.prepare('SELECT id FROM receipts WHERE uploader_id=? AND client_id=?').get(user.id, clientId); if (ex) return { id: ex.id, mime }; }
  if (db.prepare('SELECT COUNT(*) n FROM receipts WHERE uploader_id=?').get(user.id).n >= 2000) throw bad('Receipt limit reached');
  const r = db.prepare('INSERT INTO receipts(group_id,uploader_id,client_id,mime,size,sha256) VALUES(?,?,?,?,?,?)').run(g.id, user.id, clientId, mime, buf.length, crypto.createHash('sha256').update(buf).digest('hex'));
  fs.writeFileSync(filePath(r.lastInsertRowid), buf, { mode: 0o600 });
  return { id: Number(r.lastInsertRowid), mime };
}

/** Returns { file, mime } if the user belongs to the receipt's group (404 otherwise: existence is not revealed). */
export function openReceipt(user, id) {
  const r = db.prepare('SELECT * FROM receipts WHERE id=?').get(id);
  if (!r) throw notFound();
  myMember(r.group_id, user);
  const file = filePath(r.id); if (!fs.existsSync(file)) throw notFound();
  return { file, mime: r.mime, size: r.size };
}

/** Housekeeping: removes receipts not linked to any expense or draft after a week, and files without a database row. */
export function purgeReceipts() {
  db.prepare(`DELETE FROM receipts WHERE created_at < datetime('now','-7 days') AND id NOT IN (SELECT receipt_id FROM expenses WHERE receipt_id IS NOT NULL) AND id NOT IN (SELECT receipt_id FROM expense_drafts WHERE receipt_id IS NOT NULL)`).run();
  const ids = new Set(db.prepare('SELECT id FROM receipts').all().map((r) => `${r.id}.img`));
  for (const f of fs.readdirSync(dir)) if (!ids.has(f)) fs.rmSync(path.join(dir, f), { force: true });
}
