import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const check = (dir, externalKey, source) => {
  const snapshot = new DatabaseSync(path.join(dir, 'botesplit.db'), { readOnly: true });
  try {
    if (snapshot.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
        snapshot.prepare('PRAGMA foreign_key_check').get()) throw new Error('Invalid SQLite snapshot');
    const rows = snapshot.prepare('SELECT id, sha256 FROM receipts').all();
    const files = path.join(dir, 'receipts');
    if (source) fs.mkdirSync(files, { mode: 0o700 });
    for (const { id, sha256 } of rows) {
      const file = path.join(files, id + '.img');
      if (source) fs.copyFileSync(path.join(source, 'receipts', id + '.img'), file, fs.constants.COPYFILE_EXCL);
      if (createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== sha256) throw new Error('Invalid receipt ' + id);
    }
    const needsKey = snapshot.prepare("SELECT 1 FROM oidc_providers WHERE client_secret_enc <> ''").get()
      || snapshot.prepare("SELECT value FROM settings WHERE key IN ('ai_provider','mail_provider','whatsapp_confirm')").all().some((s) => JSON.parse(s.value)?.api_key_enc);
    if (!externalKey && (needsKey || fs.existsSync(path.join(source || dir, 'secret.key')))) {
      const key = path.join(dir, 'secret.key');
      if (source) fs.copyFileSync(path.join(source, 'secret.key'), key, fs.constants.COPYFILE_EXCL);
      if (Buffer.from(fs.readFileSync(key, 'utf8'), 'base64').length !== 32) throw new Error('Invalid key file');
    }
    return rows.length;
  } finally { snapshot.close(); }
};

export function backup(source, target, externalKey = false) {
  // Never reuse a previous destination. A partial set is not a valid backup.
  fs.mkdirSync(target, { mode: 0o700 });
  try {
    const db = new DatabaseSync(path.join(source, 'botesplit.db'), { readOnly: true });
    try {
      db.exec('PRAGMA busy_timeout=5000');
      db.prepare('VACUUM INTO ?').run(path.join(target, 'botesplit.db'));
    } finally { db.close(); }
    const count = check(target, externalKey, source);
    fs.writeFileSync(path.join(target, 'verified.json'), JSON.stringify({ receipts: count, externalKey, created: new Date() }));
    return count;
  } catch (error) { fs.rmSync(target, { recursive: true, force: true }); throw error; }
}

export function verify(target) {
  const { receipts, externalKey } = JSON.parse(fs.readFileSync(path.join(target, 'verified.json'), 'utf8'));
  if (check(target, externalKey) !== receipts) throw new Error('Receipt count mismatch');
  return receipts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  const [, , mode, dir] = process.argv;
  if (!dir || !['create', 'verify'].includes(mode)) throw new Error('Usage: node src/backup.js create|verify DIRECTORY');
  const n = mode === 'verify' ? verify(dir) : backup(process.env.DATA_DIR || 'data', dir, !!process.env.BOTESPLIT_SECRET_KEY);
  console.log('Verified database and %d receipts.', n);
}
