import { db, tx } from '../db/index.js';
import { rand } from '../lib/crypto.js';
import { bad, forbidden, notFound } from '../lib/errors.js';
import { parse, z, text, currency } from '../lib/validate.js';
import { computeBalances } from '../../shared/finance.js';
import { requireUser } from '../services/auth.js';
import { loadGroup, myMember, isGroupAdmin, requireGroupAdmin, memberIn, groupData } from '../services/groups.js';
import { notify, groupUsers } from '../services/notify.js';
import { processOps, syncBody } from '../services/sync.js';

export function groupSummary(g, userId) {
  const b = computeBalances(groupData(g.id)); const me = userId ? b.members.find((m) => m.user_id === userId) : null;
  return { id: g.id, name: g.name, description: g.description, currency: g.currency, pool_enabled: !!g.pool_enabled, archived: !!g.archived, members: b.members.length, total_spent: b.totalSpent, my_balance: me ? me.net : null, pool_balance: b.pool.balance };
}

export default async function groupRoutes(app) {
  app.get('/api/groups', async (req) => {
    const u = requireUser(req);
    return db.prepare('SELECT g.* FROM groups g JOIN members m ON m.group_id=g.id WHERE m.user_id=? ORDER BY g.archived, g.id DESC').all(u.id).map((g) => groupSummary(g, u.id));
  });
  app.post('/api/groups', async (req) => {
    const u = requireUser(req);
    const b = parse(z.object({ name: text(80, { min: 1 }), description: text(300).default(''), currency: currency.default(u.currency), pool_enabled: z.boolean().default(true) }), req.body);
    return tx(() => {
      const r = db.prepare('INSERT INTO groups(name,description,currency,pool_enabled,invite_code,owner_id) VALUES(?,?,?,?,?,?)').run(b.name, b.description, b.currency, b.pool_enabled ? 1 : 0, rand(12), u.id);
      db.prepare("INSERT INTO members(group_id,user_id,name,role) VALUES(?,?,?,'owner')").run(r.lastInsertRowid, u.id, u.display_name);
      return { id: Number(r.lastInsertRowid) };
    });
  });
  // Datos completos del grupo: el cliente calcula saldos con shared/finance.js (y puede hacerlo sin conexión).
  app.get('/api/groups/:id/data', async (req) => {
    const u = requireUser(req); const g = loadGroup(Number(req.params.id)); const me = myMember(g.id, u);
    return { ...groupData(g.id), me: me.id, my_role: me.role, server_time: new Date().toISOString() };
  });
  app.patch('/api/groups/:id', async (req) => {
    const u = requireUser(req); const g = loadGroup(Number(req.params.id)); requireGroupAdmin(g.id, u);
    const b = parse(z.object({ name: text(80, { min: 1 }), description: text(300), pool_enabled: z.boolean(), archived: z.boolean() }).partial(), req.body);
    const n = { ...g, ...b, pool_enabled: b.pool_enabled ?? !!g.pool_enabled, archived: b.archived ?? !!g.archived };
    db.prepare('UPDATE groups SET name=?,description=?,pool_enabled=?,archived=? WHERE id=?').run(n.name, n.description, n.pool_enabled ? 1 : 0, n.archived ? 1 : 0, g.id);
    return { ok: true };
  });
  app.post('/api/groups/:id/rotate-invite', async (req) => { const u = requireUser(req); const g = loadGroup(Number(req.params.id)); requireGroupAdmin(g.id, u); const code = rand(12); db.prepare('UPDATE groups SET invite_code=? WHERE id=?').run(code, g.id); return { invite_code: code }; });
  app.delete('/api/groups/:id', async (req) => {
    const u = requireUser(req); const g = loadGroup(Number(req.params.id));
    if (myMember(g.id, u).role !== 'owner') throw forbidden('Solo el propietario puede eliminar el grupo');
    db.prepare('DELETE FROM groups WHERE id=?').run(g.id); return { ok: true };
  });

  // Invitaciones
  const byCode = (code) => { const g = db.prepare('SELECT * FROM groups WHERE invite_code=? AND archived=0').get(String(code).slice(0, 64)); if (!g) throw notFound('Invitación no válida'); return g; };
  app.get('/api/join/:code', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const u = requireUser(req); const g = byCode(req.params.code);
    return { id: g.id, name: g.name, already: !!db.prepare('SELECT 1 FROM members WHERE group_id=? AND user_id=?').get(g.id, u.id), ghosts: db.prepare('SELECT id,name FROM members WHERE group_id=? AND user_id IS NULL').all(g.id) };
  });
  app.post('/api/join/:code', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const u = requireUser(req); const g = byCode(req.params.code); const b = parse(z.object({ claim_member_id: z.number().int().positive().optional() }), req.body);
    if (db.prepare('SELECT 1 FROM members WHERE group_id=? AND user_id=?').get(g.id, u.id)) return { id: g.id };
    if (b.claim_member_id) {
      const m = db.prepare('SELECT * FROM members WHERE id=? AND group_id=? AND user_id IS NULL').get(b.claim_member_id, g.id); if (!m) throw bad('Ese participante ya no está disponible');
      db.prepare('UPDATE members SET user_id=? WHERE id=?').run(u.id, m.id);
    } else db.prepare('INSERT INTO members(group_id,user_id,name) VALUES(?,?,?)').run(g.id, u.id, u.display_name);
    notify(groupUsers(g.id, u.id), 'member_joined', g.name, `${u.display_name} se ha unido al grupo`, `/#/g/${g.id}`);
    return { id: g.id };
  });

  // Miembros
  app.post('/api/groups/:id/members', async (req) => {
    const u = requireUser(req); const g = loadGroup(Number(req.params.id)); requireGroupAdmin(g.id, u);
    const { name } = parse(z.object({ name: text(60, { min: 1 }) }), req.body);
    if (db.prepare('SELECT COUNT(*) n FROM members WHERE group_id=?').get(g.id).n >= 200) throw bad('Máximo 200 miembros');
    return { id: Number(db.prepare('INSERT INTO members(group_id,name) VALUES(?,?)').run(g.id, name).lastInsertRowid) };
  });
  app.patch('/api/groups/:id/members/:mid', async (req) => {
    const u = requireUser(req); const g = loadGroup(Number(req.params.id)); const me = myMember(g.id, u); const m = memberIn(g.id, Number(req.params.mid));
    const b = parse(z.object({ name: text(60, { min: 1 }), role: z.enum(['admin', 'member']) }).partial(), req.body);
    if (!isGroupAdmin(me) && m.id !== me.id) throw forbidden();
    if (b.name) db.prepare('UPDATE members SET name=? WHERE id=?').run(b.name, m.id);
    if (b.role) { if (me.role !== 'owner' || m.role === 'owner' || !m.user_id) throw forbidden(); db.prepare('UPDATE members SET role=? WHERE id=?').run(b.role, m.id); }
    return { ok: true };
  });
  app.delete('/api/groups/:id/members/:mid', async (req) => {
    const u = requireUser(req); const g = loadGroup(Number(req.params.id)); const me = myMember(g.id, u); const m = memberIn(g.id, Number(req.params.mid));
    if (m.role === 'owner') throw forbidden('El propietario no puede salir; elimina el grupo o transfiérelo');
    if (!isGroupAdmin(me) && m.id !== me.id) throw forbidden();
    const used = db.prepare(`SELECT (SELECT COUNT(*) FROM shares WHERE member_id=?1)+(SELECT COUNT(*) FROM expenses WHERE paid_by=?1)+(SELECT COUNT(*) FROM pool_moves WHERE member_id=?1)+(SELECT COUNT(*) FROM settlements WHERE from_member=?1 OR to_member=?1) n`).get(m.id).n;
    if (used) throw bad('Tiene movimientos en el grupo; no se puede quitar sin perder el historial. Déjalo con saldo cero.');
    db.prepare('DELETE FROM members WHERE id=?').run(m.id); return { ok: true };
  });

  // Escrituras del libro (gastos, fondo, pagos): único punto de entrada, idempotente, válido online y offline.
  app.post('/api/sync', { bodyLimit: 512 * 1024, config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    const u = requireUser(req); const { ops } = parse(syncBody, req.body);
    return { results: processOps(u, ops), server_time: new Date().toISOString() };
  });
}
