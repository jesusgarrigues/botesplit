import { db, tx, getSetting } from '../db/index.js';
import { HttpError, bad, forbidden, notFound } from '../lib/errors.js';
import { N_ } from '../lib/i18n.js';
import { parse, z, text, isoDate } from '../lib/validate.js';
import { CATEGORIES, SPLIT_TYPES, computeShares, FinanceError } from '../../shared/finance.js';
import { isKnownMethod } from '../../shared/payment-methods.js';
import { loadGroup, myMember, isGroupAdmin, memberIn, groupBalances } from './groups.js';
import { notify, groupUsers } from './notify.js';

/** Version conflict (concurrent edit): the client decides what to do. */
export class ConflictError extends HttpError {
  constructor(reason, current) { super(409, 'Conflict'); this.reason = reason; this.current = current; }
}

const money = z.number().int(N_('Invalid amount')).positive(N_('Amount must be greater than 0')).max(100_000_000_00, N_('Invalid amount'));
const id = z.number().int().positive();
export const expenseSchema = z.object({
  description: text(120, { min: 1 }), amount: money, paid_by: id.nullable().optional(), from_pool: z.boolean().default(false),
  category: z.enum(CATEGORIES).default('other'), split_type: z.enum(SPLIT_TYPES).default('equal'), date: isoDate, notes: text(500).default(''),
  parts: z.array(z.object({ member_id: id, value: z.number().finite() })).min(1, N_('Select at least one participant')).max(200),
  receipt_id: id.nullable().optional(), draft_id: id.optional(),
});
export const poolSchema = z.object({ member_id: id, kind: z.enum(['deposit', 'withdraw']), amount: money, date: isoDate, note: text(200).default('') });
const part = z.object({ method: text(40, { min: 1 }), amount: money });
/** `parts` splits one payment across methods (3 cash + 10 Bizum + 3 transfer); `method` alone is the single-method shorthand. */
export const settlementSchema = z.object({ expected_debt: money.optional(), kind: z.enum(['payment', 'advance', 'gift', 'forgive']).default('payment'), covered_member: id.optional(), from_member: id, to_member: id, amount: money, date: isoDate, method: text(40, { min: 1 }).optional(), parts: z.array(part).min(1).max(8).optional(), note: text(200).default('') });
/** Normalises and validates the payment parts of a (group or community) settlement. */
export function paymentParts(x) {
  const parts = x.parts ?? [{ method: x.method ?? 'cash', amount: x.amount }];
  if (parts.reduce((a, p) => a + p.amount, 0) !== x.amount) throw bad('The payment methods do not add up to the amount');
  for (const p of parts) if (!isKnownMethod(p.method, paymentConfig())) throw bad('Unknown payment method');
  return parts;
}

export const paymentConfig = () => ({ country: getSetting('country', null), enabled: getSetting('payment_methods_enabled', null), custom: getSetting('payment_methods_custom', []) });

const fm = (c, cur, loc = 'en') => new Intl.NumberFormat(loc, { style: 'currency', currency: cur }).format(c / 100);
const expenseRow = (eid) => { const e = db.prepare('SELECT * FROM expenses WHERE id=?').get(eid); return e && { ...e, from_pool: !!e.from_pool, shares: db.prepare('SELECT member_id, share FROM shares WHERE expense_id=?').all(eid) }; };

function checkReceipt(g, receiptId) {
  if (!receiptId) return null;
  const r = db.prepare('SELECT group_id FROM receipts WHERE id=?').get(receiptId);
  if (!r || r.group_id !== g.id) throw bad('Invalid receipt');
  return receiptId;
}
export function prepareExpense(g, input) {
  const x = parse(expenseSchema, input);
  if (x.from_pool && !g.pool_enabled) throw bad('This group does not use a common fund');
  if (!x.from_pool && !x.paid_by) throw bad('Say who paid');
  const paid_by = x.from_pool ? null : memberIn(g.id, x.paid_by).id;
  for (const p of x.parts) memberIn(g.id, p.member_id);
  let shares; try { shares = computeShares(x.split_type, x.amount, x.parts); } catch (e) { if (e instanceof FinanceError) throw bad(e.message); throw e; }
  return { ...x, paid_by, shares, receipt_id: checkReceipt(g, x.receipt_id) };
}
const assertWritable = (g) => { if (g.archived) throw bad('The group is archived (read-only)'); };
const canEdit = (me, createdBy, user) => { if (!isGroupAdmin(me) && createdBy !== user.id) throw forbidden('Only its creator or a group administrator'); };

export function createExpense(user, groupId, input, advance) {
  const g = loadGroup(groupId); myMember(g.id, user); assertWritable(g);
  const x = prepareExpense(g, input);
  const id_ = tx(() => {
    advance?.();
    const r = db.prepare('INSERT INTO expenses(group_id,description,amount,paid_by,from_pool,category,split_type,date,notes,receipt_id,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
      .run(g.id, x.description, x.amount, x.paid_by, x.from_pool ? 1 : 0, x.category, x.split_type, x.date, x.notes, x.receipt_id, user.id);
    for (const s of x.shares) db.prepare('INSERT INTO shares(expense_id,member_id,share) VALUES(?,?,?)').run(r.lastInsertRowid, s.member_id, s.share);
    if (x.draft_id) db.prepare('DELETE FROM expense_drafts WHERE id=? AND user_id=? AND group_id=?').run(x.draft_id, user.id, g.id); // confirming a draft consumes it
    return Number(r.lastInsertRowid);
  });
  notify(groupUsers(g.id, advance ? null : user.id), 'expense_added', (tr) => ({ title: `${g.name}: ${x.description}`, body: tr.t('{name} added an expense of {amount}', { name: user.display_name, amount: fm(x.amount, g.currency, tr.locale) }), url: `/#/g/${g.id}` }));
  return { id: id_, version: 1 };
}

export function updateExpense(user, expenseId, input, baseVersion) {
  const old = db.prepare('SELECT * FROM expenses WHERE id=?').get(expenseId);
  if (!old) throw baseVersion === undefined ? notFound() : new ConflictError('deleted', null);
  const g = loadGroup(old.group_id); const me = myMember(g.id, user); assertWritable(g); canEdit(me, old.created_by, user);
  if (baseVersion !== undefined && baseVersion !== old.version) throw new ConflictError('modified', expenseRow(old.id));
  const x = prepareExpense(g, input);
  const version = tx(() => {
    db.prepare(`UPDATE expenses SET description=?,amount=?,paid_by=?,from_pool=?,category=?,split_type=?,date=?,notes=?,receipt_id=?,version=version+1,updated_at=datetime('now') WHERE id=?`)
      .run(x.description, x.amount, x.paid_by, x.from_pool ? 1 : 0, x.category, x.split_type, x.date, x.notes, x.receipt_id, old.id);
    db.prepare('DELETE FROM shares WHERE expense_id=?').run(old.id);
    for (const s of x.shares) db.prepare('INSERT INTO shares(expense_id,member_id,share) VALUES(?,?,?)').run(old.id, s.member_id, s.share);
    return old.version + 1;
  });
  notify(groupUsers(g.id, user.id), 'expense_changed', (tr) => ({ title: `${g.name}: ${x.description}`, body: tr.t('{name} edited an expense', { name: user.display_name }), url: `/#/g/${g.id}` }));
  return { id: old.id, version };
}

export function deleteExpense(user, expenseId, baseVersion) {
  const e = db.prepare('SELECT * FROM expenses WHERE id=?').get(expenseId);
  if (!e) { if (baseVersion === undefined) throw notFound(); return { id: expenseId, gone: true }; } // idempotent
  const g = loadGroup(e.group_id); const me = myMember(g.id, user); assertWritable(g); canEdit(me, e.created_by, user);
  if (baseVersion !== undefined && baseVersion !== e.version) throw new ConflictError('modified', expenseRow(e.id));
  db.prepare('DELETE FROM expenses WHERE id=?').run(e.id);
  notify(groupUsers(g.id, user.id), 'expense_changed', (tr) => ({ title: `${g.name}: ${e.description}`, body: tr.t('{name} deleted an expense of {amount}', { name: user.display_name, amount: fm(e.amount, g.currency, tr.locale) }), url: `/#/g/${g.id}` }));
  return { id: e.id };
}

export function createPoolMove(user, groupId, input, advance) {
  const g = loadGroup(groupId); myMember(g.id, user); assertWritable(g);
  if (!g.pool_enabled) throw bad('This group does not use a common fund');
  const x = parse(poolSchema, input); const m = memberIn(g.id, x.member_id);
  const id_ = tx(() => {
    advance?.();
    return Number(db.prepare('INSERT INTO pool_moves(group_id,member_id,kind,amount,date,note,created_by) VALUES(?,?,?,?,?,?,?)').run(g.id, m.id, x.kind, x.amount, x.date, x.note, user.id).lastInsertRowid);
  });
  notify(groupUsers(g.id, user.id), 'pool_move', (tr) => ({ title: g.name, body: x.kind === 'deposit' ? tr.t('{name} adds {amount} to the common fund', { name: m.name, amount: fm(x.amount, g.currency, tr.locale) }) : tr.t('{name} withdraws {amount} from the common fund', { name: m.name, amount: fm(x.amount, g.currency, tr.locale) }), url: `/#/g/${g.id}` }));
  return { id: id_ };
}
export function deletePoolMove(user, pid) {
  const p = db.prepare('SELECT * FROM pool_moves WHERE id=?').get(pid); if (!p) return { id: pid, gone: true };
  const g = loadGroup(p.group_id); const me = myMember(g.id, user); assertWritable(g); canEdit(me, p.created_by, user);
  db.prepare('DELETE FROM pool_moves WHERE id=?').run(p.id); return { id: p.id };
}

export function createSettlement(user, groupId, input) {
  const g = loadGroup(groupId); const me = myMember(g.id, user); assertWritable(g);
  const x = parse(settlementSchema, input); const f = memberIn(g.id, x.from_member); const t = memberIn(g.id, x.to_member);
  if (f.id === t.id) throw bad('Source and destination are the same');
  const forgiveness = x.kind === 'forgive';
  const covering = x.kind === 'gift' || x.kind === 'advance';
  const debtor = covering ? memberIn(g.id, x.covered_member ?? 0) : f;
  if (forgiveness && t.id !== me.id) throw forbidden();
  if (covering && (me.id === debtor.id || me.id === t.id || f.id !== (x.kind === 'gift' ? debtor.id : me.id))) throw forbidden();
  if (covering || forgiveness) {
    // Recompute on the server, including when a queued request is replayed.
    const debt = groupBalances(g.id).suggestions.find((s) => s.from === debtor.id && s.to === t.id);
    if (!debt || x.amount > debt.amount) throw bad('The outstanding balance has changed. Check the amount.');
  }
  if (x.kind === 'payment' && x.expected_debt !== undefined) {
    const balances = groupBalances(g.id);
    const debt = (balances.unit_suggestions || balances.suggestions).find(s =>
      (s.from_unit || [s.from]).includes(f.id) && (s.to_unit || [s.to]).includes(t.id));
    if (debt?.amount !== x.expected_debt || x.amount > x.expected_debt)
      throw bad('The outstanding balance has changed. Check the amount.');
  }
  const parts = forgiveness ? [] : paymentParts(x);
  const method = forgiveness ? 'forgive' : parts.length > 1 ? 'multiple' : parts[0].method;
  const id_ = tx(() => {
    const sid = Number(db.prepare(`INSERT INTO settlements(group_id,from_member,to_member,amount,date,method,note,created_by,kind,covered_member,actual_payer)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(g.id, f.id, t.id, x.amount, x.date, method, x.note, user.id, x.kind, covering ? debtor.id : null, covering ? me.id : null).lastInsertRowid);
    for (const p of parts) db.prepare('INSERT INTO settlement_parts(settlement_id,method,amount) VALUES(?,?,?)').run(sid, p.method, p.amount);
    return sid;
  });
  notify(groupUsers(g.id, user.id), 'settlement', (tr) => {
    const names = { from: covering ? me.name : f.name, to: t.name, debtor: debtor.name, amount: fm(x.amount, g.currency, tr.locale) };
    const body = forgiveness ? tr.t('{to} forgave {amount} owed by {debtor}', names)
      : covering ? tr.t('{from} paid {amount} to {to} for {debtor}', names) : tr.t('{from} paid {amount} to {to}', names);
    return { title: g.name, body, url: `/#/g/${g.id}` };
  });
  return { id: id_ };
}
export function deleteSettlement(user, sid) {
  const s = db.prepare('SELECT * FROM settlements WHERE id=?').get(sid); if (!s) return { id: sid, gone: true };
  const g = loadGroup(s.group_id); const me = myMember(g.id, user); assertWritable(g); canEdit(me, s.created_by, user);
  if (s.kind !== 'payment' && s.created_by !== user.id) throw forbidden();
  db.prepare('DELETE FROM settlements WHERE id=?').run(s.id); return { id: s.id };
}
