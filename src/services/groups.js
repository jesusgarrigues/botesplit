import { db } from '../db/index.js';
import { notFound, forbidden, bad } from '../lib/errors.js';
import { computeBalances } from '../../shared/finance.js';

export const loadGroup = (id) => { const g = db.prepare('SELECT * FROM groups WHERE id=?').get(id); if (!g) throw notFound('Group not found'); return g; };
/** The user must be a member; otherwise 404 (the group's existence is not revealed). */
export function myMember(groupId, user) {
  const m = db.prepare('SELECT * FROM members WHERE group_id=? AND user_id=?').get(groupId, user.id);
  if (!m) throw notFound('Group not found');
  return m;
}
export const isGroupAdmin = (m) => m.role === 'owner' || m.role === 'admin';
export const requireGroupAdmin = (groupId, user) => { const m = myMember(groupId, user); if (!isGroupAdmin(m)) throw forbidden(); return m; };
export function memberIn(groupId, id) {
  const m = db.prepare('SELECT * FROM members WHERE id=? AND group_id=?').get(id, groupId);
  if (!m) throw bad('Invalid member');
  return m;
}

/** All raw data of a group (the client can recompute balances offline with shared/finance.js). */
export function groupData(groupId) {
  const g = loadGroup(groupId);
  const members = db.prepare(`SELECT m.id, m.user_id, m.person_id, m.name, m.role, COALESCE(u.color,'#64748b') color,
      CASE WHEN cp.household_id IS NOT NULL THEN 'c'||cp.household_id WHEN m.household_id IS NOT NULL THEN 'g'||m.household_id END unit
    FROM members m LEFT JOIN users u ON u.id=m.user_id LEFT JOIN community_people cp ON cp.id=m.person_id WHERE m.group_id=? ORDER BY m.id`).all(groupId);
  const parts = new Map();
  for (const p of db.prepare('SELECT sp.* FROM settlement_parts sp JOIN settlements s ON s.id=sp.settlement_id WHERE s.group_id=?').all(groupId)) { if (!parts.has(p.settlement_id)) parts.set(p.settlement_id, []); parts.get(p.settlement_id).push({ method: p.method, amount: p.amount }); }
  const expenses = db.prepare('SELECT * FROM expenses WHERE group_id=? ORDER BY date DESC, id DESC').all(groupId);
  const sh = new Map();
  for (const s of db.prepare('SELECT s.* FROM shares s JOIN expenses e ON e.id=s.expense_id WHERE e.group_id=?').all(groupId)) {
    if (!sh.has(s.expense_id)) sh.set(s.expense_id, []);
    sh.get(s.expense_id).push({ member_id: s.member_id, share: s.share });
  }
  return {
    group: { id: g.id, savings_goal: g.savings_goal, budgets: JSON.parse(g.budgets), name: g.name, description: g.description, currency: g.currency, pool_enabled: !!g.pool_enabled, archived: !!g.archived, invite_code: g.invite_code, owner_id: g.owner_id, community_id: g.community_id },
    members,
    expenses: expenses.map((e) => ({ ...e, from_pool: !!e.from_pool, shares: sh.get(e.id) || [] })),
    pool_moves: db.prepare('SELECT * FROM pool_moves WHERE group_id=? ORDER BY date DESC, id DESC').all(groupId),
    settlements: db.prepare('SELECT * FROM settlements WHERE group_id=? ORDER BY date DESC, id DESC').all(groupId).map((s) => ({ ...s, parts: s.kind === 'forgive' ? [] : parts.get(s.id) || [{ method: s.method, amount: s.amount }] })),
  };
}
export const groupBalances = (groupId) => computeBalances(groupData(groupId));
