import fs from 'node:fs';
import { db, tx } from '../db/index.js';
import { hashPassword } from '../lib/crypto.js';
import { zip } from '../lib/zip.js';
import { extensionFor, filePath } from './receipts.js';

const COLORS = ['#0f766e', '#2563eb', '#7c3aed', '#db2777', '#c2410c', '#4d7c0f', '#0e7490', '#a16207'];

export async function insertUser({ username, password, display_name, email, phone, email_verified = false }) {
  const first = db.prepare('SELECT COUNT(*) n FROM users').get().n === 0;
  const ph = password ? await hashPassword(password) : null;
  const r = db.prepare('INSERT INTO users(username,email,phone,email_verified,password_hash,display_name,color,role) VALUES(?,?,?,?,?,?,?,?)')
    .run(username, email || null, phone || null, +email_verified, ph, display_name || username, COLORS[Math.floor(Math.random() * COLORS.length)], first ? 'admin' : 'user');
  return db.prepare('SELECT * FROM users WHERE id=?').get(r.lastInsertRowid);
}

/** Right of access / portability (GDPR art. 15 and 20): everything the app stores about the user. */
export function exportUserData(user) {
  const mine = db.prepare('SELECT id,group_id FROM members WHERE user_id=?').all(user.id);
  const groups = mine.map((m) => {
    const g = db.prepare('SELECT id,name,description,currency,pool_enabled,created_at FROM groups WHERE id=?').get(m.group_id);
    return { ...g, my_member_id: m.id,
      members: db.prepare('SELECT id,name,role FROM members WHERE group_id=?').all(g.id),
      expenses: db.prepare('SELECT id,description,amount,paid_by,from_pool,category,split_type,date,notes,receipt_id FROM expenses WHERE group_id=?').all(g.id),
      receipts: db.prepare('SELECT id,uploader_id,mime,size,sha256,created_at FROM receipts WHERE group_id=?').all(g.id)
        .map((r) => ({ ...r, file: `receipts/${r.id}.${extensionFor(r.mime)}` })),
      pool_moves: db.prepare('SELECT id,member_id,kind,amount,date,note FROM pool_moves WHERE group_id=?').all(g.id),
      settlements: db.prepare('SELECT id,from_member,to_member,amount,date,note,kind,actual_payer,covered_member FROM settlements WHERE group_id=?').all(g.id) };
  });
  return {
    exported_at: new Date().toISOString(),
    channels: db.prepare('SELECT channel,destination,verified,enabled FROM alert_channels WHERE user_id=?').all(user.id),
    profile: { id: user.id, username: user.username, email: user.email, phone: user.phone, email_verified: !!user.email_verified, phone_verified: !!user.phone_verified, display_name: user.display_name, currency: user.currency, created_at: user.created_at },
    passkeys: db.prepare('SELECT name,created_at FROM passkeys WHERE user_id=?').all(user.id),
    api_tokens: db.prepare('SELECT name,created_at,last_used,expires_at FROM api_tokens WHERE user_id=?').all(user.id),
    notifications: db.prepare('SELECT type,title,body,created_at FROM notifications WHERE user_id=?').all(user.id),
    groups,
  };
}

/**
 * The same data as an archive: `botesplit-my-data.json` plus the receipt images, under the
 * file names that the JSON points at. A receipt whose file is missing from disk is listed
 * in the JSON but left out of the archive, so an incomplete folder still produces an export.
 */
export function exportUserArchive(user) {
  const data = exportUserData(user);
  const entries = [{ name: 'botesplit-my-data.json', data: Buffer.from(JSON.stringify(data, null, 2), 'utf8'), date: new Date(data.exported_at) }];
  for (const group of data.groups) {
    for (const receipt of group.receipts) {
      let image;
      try { image = fs.readFileSync(filePath(receipt.id)); } catch { continue; }
      entries.push({ name: receipt.file, data: image, date: new Date(`${receipt.created_at.replace(' ', 'T')}Z`) });
    }
  }
  return zip(entries);
}

/**
 * Deletes the account (right to erasure). The groups' accounting history is kept, but the person becomes
 * "Deleted user". If they owned a group with other people, ownership passes to another member.
 */
export function deleteAccount(user) {
  tx(() => {
    for (const g of db.prepare('SELECT id FROM groups WHERE owner_id=?').all(user.id)) {
      const heir = db.prepare(`SELECT id,user_id FROM members WHERE group_id=? AND user_id IS NOT NULL AND user_id<>? ORDER BY (role='admin') DESC, id LIMIT 1`).get(g.id, user.id);
      if (heir) { db.prepare("UPDATE members SET role='owner' WHERE id=?").run(heir.id); db.prepare('UPDATE groups SET owner_id=? WHERE id=?').run(heir.user_id, g.id); }
      else db.prepare('DELETE FROM groups WHERE id=?').run(g.id);
    }
    for (const c of db.prepare('SELECT community_id id FROM community_people WHERE user_id=? AND role=\'owner\'').all(user.id)) {
      const heir = db.prepare(`SELECT id,user_id FROM community_people WHERE community_id=? AND user_id IS NOT NULL AND user_id<>? ORDER BY (role='admin') DESC, id LIMIT 1`).get(c.id, user.id);
      if (heir) { db.prepare("UPDATE community_people SET role='owner' WHERE id=?").run(heir.id); db.prepare('UPDATE communities SET owner_id=? WHERE id=?').run(heir.user_id, c.id); }
      else db.prepare('DELETE FROM communities WHERE id=?').run(c.id);
    }
    db.prepare("UPDATE community_people SET name='Deleted user', role='member' WHERE user_id=?").run(user.id);
    db.prepare("UPDATE members SET name='Deleted user', role='member' WHERE user_id=?").run(user.id);
    db.prepare('DELETE FROM users WHERE id=?').run(user.id);
  });
}
