import { db, tx } from '../db/index.js';
import { hashPassword } from '../lib/crypto.js';

const COLORS = ['#0f766e', '#2563eb', '#7c3aed', '#db2777', '#c2410c', '#4d7c0f', '#0e7490', '#a16207'];

export async function insertUser({ username, password, display_name, email }) {
  const first = db.prepare('SELECT COUNT(*) n FROM users').get().n === 0;
  const ph = password ? await hashPassword(password) : null;
  const r = db.prepare('INSERT INTO users(username,email,password_hash,display_name,color,role) VALUES(?,?,?,?,?,?)')
    .run(username, email || null, ph, display_name || username, COLORS[Math.floor(Math.random() * COLORS.length)], first ? 'admin' : 'user');
  return db.prepare('SELECT * FROM users WHERE id=?').get(r.lastInsertRowid);
}

/** Derecho de acceso/portabilidad (RGPD art. 15 y 20): todo lo que la app guarda sobre el usuario. */
export function exportUserData(user) {
  const mine = db.prepare('SELECT id,group_id FROM members WHERE user_id=?').all(user.id);
  const groups = mine.map((m) => {
    const g = db.prepare('SELECT id,name,description,currency,pool_enabled,created_at FROM groups WHERE id=?').get(m.group_id);
    return { ...g, my_member_id: m.id,
      members: db.prepare('SELECT id,name,role FROM members WHERE group_id=?').all(g.id),
      expenses: db.prepare('SELECT id,description,amount,paid_by,from_pool,category,split_type,date,notes FROM expenses WHERE group_id=?').all(g.id),
      pool_moves: db.prepare('SELECT id,member_id,kind,amount,date,note FROM pool_moves WHERE group_id=?').all(g.id),
      settlements: db.prepare('SELECT id,from_member,to_member,amount,date,note FROM settlements WHERE group_id=?').all(g.id) };
  });
  return {
    exported_at: new Date().toISOString(),
    profile: { id: user.id, username: user.username, email: user.email, display_name: user.display_name, currency: user.currency, created_at: user.created_at },
    passkeys: db.prepare('SELECT name,created_at FROM passkeys WHERE user_id=?').all(user.id),
    api_tokens: db.prepare('SELECT name,created_at,last_used,expires_at FROM api_tokens WHERE user_id=?').all(user.id),
    notifications: db.prepare('SELECT type,title,body,created_at FROM notifications WHERE user_id=?').all(user.id),
    groups,
  };
}

/**
 * Elimina la cuenta (derecho de supresión). El historial contable de los grupos se conserva, pero la persona
 * queda como «Usuario eliminado». Si era propietaria de un grupo con más gente, la propiedad pasa a otro miembro.
 */
export function deleteAccount(user) {
  tx(() => {
    for (const g of db.prepare('SELECT id FROM groups WHERE owner_id=?').all(user.id)) {
      const heir = db.prepare(`SELECT id,user_id FROM members WHERE group_id=? AND user_id IS NOT NULL AND user_id<>? ORDER BY (role='admin') DESC, id LIMIT 1`).get(g.id, user.id);
      if (heir) { db.prepare("UPDATE members SET role='owner' WHERE id=?").run(heir.id); db.prepare('UPDATE groups SET owner_id=? WHERE id=?').run(heir.user_id, g.id); }
      else db.prepare('DELETE FROM groups WHERE id=?').run(g.id);
    }
    db.prepare("UPDATE members SET name='Usuario eliminado', role='member' WHERE user_id=?").run(user.id);
    db.prepare('DELETE FROM users WHERE id=?').run(user.id);
  });
}
