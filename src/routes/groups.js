import { plans, schedule, updatePlan } from '../services/plans.js';
import { db, tx } from '../db/index.js';
import { rand } from '../lib/crypto.js';
import { bad, forbidden, notFound } from '../lib/errors.js';
import { parse, z, text } from '../lib/validate.js';
import { computeBalances } from '../../shared/finance.js';
import { requireUser } from '../services/auth.js';
import { loadGroup, myMember, isGroupAdmin, requireGroupAdmin, memberIn, groupData } from '../services/groups.js';
import { notify, groupUsers } from '../services/notify.js';
import { linkMemberToCommunity, claimPerson } from '../services/communities.js';
import { createGroup, budgets } from '../services/group-create.js';
import { processOps, syncBody } from '../services/sync.js';

export function groupSummary(g, userId) {
  const b = computeBalances(groupData(g.id)); const me = userId ? b.members.find((m) => m.user_id === userId) : null;
  return { id: g.id, budgets: JSON.parse(g.budgets), name: g.name, description: g.description, currency: g.currency, pool_enabled: !!g.pool_enabled, archived: !!g.archived, members: b.members.length, total_spent: b.totalSpent, my_balance: me ? me.net : null, pool_balance: b.pool.balance };
}

export default async function groupRoutes(app) {
  app.get('/api/groups', async (req) => {
    const u = requireUser(req);
    return db.prepare('SELECT g.* FROM groups g JOIN members m ON m.group_id=g.id WHERE m.user_id=? ORDER BY g.archived, g.id DESC').all(u.id).map((g) => groupSummary(g, u.id));
  });
  app.post('/api/groups', async (req) => createGroup(requireUser(req), req.body));
  // Full group data: the client computes balances with shared/finance.js (and can do so offline).
  app.get('/api/groups/:id/data', async (req) => {
    const u = requireUser(req); const g = loadGroup(Number(req.params.id)); const me = myMember(g.id, u);
    const d = groupData(g.id);
    const community = g.community_id ? db.prepare('SELECT id,name,currency FROM communities WHERE id=?').get(g.community_id) : null;
    const community_people = g.community_id ? db.prepare('SELECT id,user_id,name FROM community_people WHERE community_id=? ORDER BY name').all(g.community_id) : [];
    return { ...d, schedules: plans(g.id), community, community_people, me: me.id, my_role: me.role, server_time: new Date().toISOString() };
  });
  // Acknowledgment only. Recording the payment already updated both balances.
  app.post('/api/groups/:id/payments/:payment/confirm', async req => {
    const u = requireUser(req);
    const g = loadGroup(Number(req.params.id));
    const me = myMember(g.id, u);
    if (g.archived) throw bad('The group is archived (read-only)');
    const s = db.prepare('SELECT * FROM settlements WHERE group_id=? AND id=?').get(g.id, Number(req.params.payment));
    if (!s) throw notFound();
    if (s.to_member !== me.id || s.kind === 'forgive') throw forbidden();
    db.prepare('UPDATE settlements SET received_at=COALESCE(received_at, CURRENT_TIMESTAMP) WHERE id=?').run(s.id);
    return { ok: true };
  });
  app.post('/api/groups/:id/plans', async req => schedule(requireUser(req), Number(req.params.id), req.body));
  app.post('/api/groups/:id/plans/:plan', async req => updatePlan(requireUser(req), Number(req.params.id),
    Number(req.params.plan), req.body?.action, req.body?.due));
  app.put('/api/groups/:id/goal', async req => {
    const user = requireUser(req);
    const g = loadGroup(Number(req.params.id));
    requireGroupAdmin(g.id, user);
    if (!g.pool_enabled || g.archived) throw bad('Invalid request');
    const { amount } = parse(z.object({ amount: z.number().int().positive().max(999999999).nullable() }), req.body);
    db.prepare('UPDATE groups SET savings_goal=? WHERE id=?').run(amount, g.id);
    return { ok: true };
  });
  app.patch('/api/groups/:id', async (req) => {
    const u = requireUser(req); const g = loadGroup(Number(req.params.id)); requireGroupAdmin(g.id, u);
    const b = parse(z.object({ budgets, name: text(80, { min: 1 }), description: text(300), pool_enabled: z.boolean(), archived: z.boolean() }).partial(), req.body);
    const n = { ...g, ...b, pool_enabled: b.pool_enabled ?? !!g.pool_enabled, archived: b.archived ?? !!g.archived };
    db.prepare('UPDATE groups SET name=?,description=?,pool_enabled=?,archived=?,budgets=? WHERE id=?').run(n.name, n.description, n.pool_enabled ? 1 : 0, n.archived ? 1 : 0, b.budgets ? JSON.stringify(b.budgets) : g.budgets, g.id);
    return { ok: true };
  });
  app.post('/api/groups/:id/rotate-invite', async (req) => { const u = requireUser(req); const g = loadGroup(Number(req.params.id)); requireGroupAdmin(g.id, u); const code = rand(12); db.prepare('UPDATE groups SET invite_code=? WHERE id=?').run(code, g.id); return { invite_code: code }; });
  app.delete('/api/groups/:id', async (req) => {
    const u = requireUser(req); const g = loadGroup(Number(req.params.id));
    if (myMember(g.id, u).role !== 'owner') throw forbidden('Only the owner can delete the group');
    db.prepare('DELETE FROM groups WHERE id=?').run(g.id); return { ok: true };
  });

  // Invitaciones
  const byCode = (code) => { const g = db.prepare('SELECT * FROM groups WHERE invite_code=? AND archived=0').get(String(code).slice(0, 64)); if (!g) throw notFound('Invalid invitation'); return g; };
  app.get('/api/join/:code', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const u = requireUser(req); const g = byCode(req.params.code);
    return { id: g.id, name: g.name, already: !!db.prepare('SELECT 1 FROM members WHERE group_id=? AND user_id=?').get(g.id, u.id), ghosts: db.prepare('SELECT id,name FROM members WHERE group_id=? AND user_id IS NULL').all(g.id) };
  });
  app.post('/api/join/:code', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const u = requireUser(req); const g = byCode(req.params.code); const b = parse(z.object({ claim_member_id: z.number().int().positive().optional() }), req.body);
    if (db.prepare('SELECT 1 FROM members WHERE group_id=? AND user_id=?').get(g.id, u.id)) return { id: g.id };
    if (b.claim_member_id) {
      const m = db.prepare('SELECT * FROM members WHERE id=? AND group_id=? AND user_id IS NULL').get(b.claim_member_id, g.id); if (!m) throw bad('That participant is no longer available');
      db.prepare('UPDATE members SET user_id=? WHERE id=?').run(u.id, m.id);
      if (g.community_id) claimPerson({ ...m, user_id: u.id }, u, g.community_id);
    } else {
      const mid = Number(db.prepare('INSERT INTO members(group_id,user_id,name) VALUES(?,?,?)').run(g.id, u.id, u.display_name).lastInsertRowid);
      if (g.community_id) linkMemberToCommunity({ id: mid, user_id: u.id, name: u.display_name }, g.community_id); // joining a group joins its community
    }
    notify(groupUsers(g.id, u.id), 'member_joined', (tr) => ({ title: g.name, body: tr.t('{name} joined the group', { name: u.display_name }), url: `/#/g/${g.id}` }));
    return { id: g.id };
  });

  // Miembros
  app.post('/api/groups/:id/members', async (req) => {
    const u = requireUser(req); const g = loadGroup(Number(req.params.id)); requireGroupAdmin(g.id, u);
    const { name, person_id } = parse(z.object({ name: text(60, { min: 1 }), person_id: z.number().int().positive().optional() }), req.body);
    if (db.prepare('SELECT COUNT(*) n FROM members WHERE group_id=?').get(g.id).n >= 200) throw bad('Maximum 200 members');
    return tx(() => {
      const person = person_id && g.community_id ? db.prepare('SELECT * FROM community_people WHERE id=? AND community_id=?').get(person_id, g.community_id) : null;
      if (person_id && !person) throw bad('Invalid member');
      if (person && db.prepare('SELECT 1 FROM members WHERE group_id=? AND person_id=?').get(g.id, person.id)) throw bad('Invalid member');
      const mid = Number(db.prepare('INSERT INTO members(group_id,user_id,name) VALUES(?,?,?)').run(g.id, person?.user_id ?? null, person?.name ?? name).lastInsertRowid);
      if (g.community_id) linkMemberToCommunity({ id: mid, user_id: person?.user_id ?? null, name: person?.name ?? name }, g.community_id, { personId: person?.id });
      return { id: mid };
    });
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
    if (m.role === 'owner') throw forbidden('The owner cannot leave; delete the group or transfer it');
    if (!isGroupAdmin(me) && m.id !== me.id) throw forbidden();
    const used = db.prepare(`SELECT (SELECT COUNT(*) FROM shares WHERE member_id=?1)+(SELECT COUNT(*) FROM expenses WHERE paid_by=?1)+(SELECT COUNT(*) FROM pool_moves WHERE member_id=?1)+(SELECT COUNT(*) FROM settlements WHERE from_member=?1 OR to_member=?1 OR actual_payer=?1 OR covered_member=?1) n`).get(m.id).n;
    if (used) throw bad('They have activity in the group and cannot be removed without losing history. Leave them with a zero balance.');
    db.prepare('DELETE FROM members WHERE id=?').run(m.id); return { ok: true };
  });

  // Ledger writes (expenses, fund, payments): the single entry point, idempotent, valid online and offline.
  app.post('/api/sync', { bodyLimit: 512 * 1024, config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    const u = requireUser(req); const { ops } = parse(syncBody, req.body);
    return { results: processOps(u, ops), server_time: new Date().toISOString() };
  });
}
