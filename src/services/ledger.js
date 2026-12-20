import { db, tx } from '../db/index.js';
import { HttpError, bad, forbidden, notFound } from '../lib/errors.js';
import { parse, z, text, isoDate } from '../lib/validate.js';
import { CATEGORIES, SPLIT_TYPES, computeShares, FinanceError } from '../../shared/finance.js';
import { loadGroup, myMember, isGroupAdmin, memberIn } from './groups.js';
import { notify, groupUsers } from './notify.js';

/** Conflicto de versión (edición concurrente): el cliente decide qué hacer. */
export class ConflictError extends HttpError {
  constructor(reason, current) { super(409, reason); this.reason = reason; this.current = current; }
}

const money = z.number().int('Importe no válido').positive('El importe debe ser mayor que 0').max(100_000_000_00, 'Importe demasiado grande');
export const expenseSchema = z.object({
  description: text(120, { min: 1 }), amount: money, paid_by: z.number().int().positive().nullable().optional(), from_pool: z.boolean().default(false),
  category: z.enum(CATEGORIES).default('otros'), split_type: z.enum(SPLIT_TYPES).default('equal'), date: isoDate, notes: text(500).default(''),
  parts: z.array(z.object({ member_id: z.number().int().positive(), value: z.number().finite() })).min(1, 'Selecciona al menos un participante').max(200),
});
export const poolSchema = z.object({ member_id: z.number().int().positive(), kind: z.enum(['deposit', 'withdraw']), amount: money, date: isoDate, note: text(200).default('') });
export const settlementSchema = z.object({ from_member: z.number().int().positive(), to_member: z.number().int().positive(), amount: money, date: isoDate, note: text(200).default('') });

const fm = (c, cur) => new Intl.NumberFormat('es-ES', { style: 'currency', currency: cur }).format(c / 100);
const expenseRow = (id) => { const e = db.prepare('SELECT * FROM expenses WHERE id=?').get(id); return e && { ...e, from_pool: !!e.from_pool, shares: db.prepare('SELECT member_id, share FROM shares WHERE expense_id=?').all(id) }; };

function prepareExpense(g, input) {
  const x = parse(expenseSchema, input);
  if (x.from_pool && !g.pool_enabled) throw bad('Este grupo no usa fondo común');
  if (!x.from_pool && !x.paid_by) throw bad('Indica quién pagó');
  const paid_by = x.from_pool ? null : memberIn(g.id, x.paid_by).id;
  for (const p of x.parts) memberIn(g.id, p.member_id);
  let shares; try { shares = computeShares(x.split_type, x.amount, x.parts); } catch (e) { if (e instanceof FinanceError) throw bad(e.message); throw e; }
  return { ...x, paid_by, shares };
}
function assertWritable(g) { if (g.archived) throw bad('El grupo está archivado (solo lectura)'); }
function canEdit(me, createdBy, user) { if (!isGroupAdmin(me) && createdBy !== user.id) throw forbidden('Solo quien lo creó o un administrador del grupo'); }

export function createExpense(user, groupId, input) {
  const g = loadGroup(groupId); myMember(g.id, user); assertWritable(g);
  const x = prepareExpense(g, input);
  const id = tx(() => {
    const r = db.prepare('INSERT INTO expenses(group_id,description,amount,paid_by,from_pool,category,split_type,date,notes,created_by) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(g.id, x.description, x.amount, x.paid_by, x.from_pool ? 1 : 0, x.category, x.split_type, x.date, x.notes, user.id);
    for (const s of x.shares) db.prepare('INSERT INTO shares(expense_id,member_id,share) VALUES(?,?,?)').run(r.lastInsertRowid, s.member_id, s.share);
    return Number(r.lastInsertRowid);
  });
  notify(groupUsers(g.id, user.id), 'expense_added', `${g.name}: ${x.description}`, `${user.display_name} ha añadido un gasto de ${fm(x.amount, g.currency)}`, `/#/g/${g.id}`);
  return { id, version: 1 };
}

export function updateExpense(user, expenseId, input, baseVersion) {
  const old = db.prepare('SELECT * FROM expenses WHERE id=?').get(expenseId);
  if (!old) throw baseVersion === undefined ? notFound() : new ConflictError('deleted', null);
  const g = loadGroup(old.group_id); const me = myMember(g.id, user); assertWritable(g); canEdit(me, old.created_by, user);
  if (baseVersion !== undefined && baseVersion !== old.version) throw new ConflictError('modified', expenseRow(old.id));
  const x = prepareExpense(g, input);
  const version = tx(() => {
    db.prepare(`UPDATE expenses SET description=?,amount=?,paid_by=?,from_pool=?,category=?,split_type=?,date=?,notes=?,version=version+1,updated_at=datetime('now') WHERE id=?`)
      .run(x.description, x.amount, x.paid_by, x.from_pool ? 1 : 0, x.category, x.split_type, x.date, x.notes, old.id);
    db.prepare('DELETE FROM shares WHERE expense_id=?').run(old.id);
    for (const s of x.shares) db.prepare('INSERT INTO shares(expense_id,member_id,share) VALUES(?,?,?)').run(old.id, s.member_id, s.share);
    return old.version + 1;
  });
  notify(groupUsers(g.id, user.id), 'expense_changed', `${g.name}: ${x.description}`, `${user.display_name} ha modificado un gasto`, `/#/g/${g.id}`);
  return { id: old.id, version };
}

export function deleteExpense(user, expenseId, baseVersion) {
  const e = db.prepare('SELECT * FROM expenses WHERE id=?').get(expenseId);
  if (!e) { if (baseVersion === undefined) throw notFound(); return { id: expenseId, gone: true }; } // idempotente
  const g = loadGroup(e.group_id); const me = myMember(g.id, user); assertWritable(g); canEdit(me, e.created_by, user);
  if (baseVersion !== undefined && baseVersion !== e.version) throw new ConflictError('modified', expenseRow(e.id));
  db.prepare('DELETE FROM expenses WHERE id=?').run(e.id);
  notify(groupUsers(g.id, user.id), 'expense_changed', `${g.name}: ${e.description}`, `${user.display_name} ha eliminado un gasto de ${fm(e.amount, g.currency)}`, `/#/g/${g.id}`);
  return { id: e.id };
}

export function createPoolMove(user, groupId, input) {
  const g = loadGroup(groupId); myMember(g.id, user); assertWritable(g);
  if (!g.pool_enabled) throw bad('Este grupo no usa fondo común');
  const x = parse(poolSchema, input); const m = memberIn(g.id, x.member_id);
  const id = Number(db.prepare('INSERT INTO pool_moves(group_id,member_id,kind,amount,date,note,created_by) VALUES(?,?,?,?,?,?,?)').run(g.id, m.id, x.kind, x.amount, x.date, x.note, user.id).lastInsertRowid);
  notify(groupUsers(g.id, user.id), 'pool_move', g.name, `${m.name} ${x.kind === 'deposit' ? 'aporta' : 'retira'} ${fm(x.amount, g.currency)} ${x.kind === 'deposit' ? 'al' : 'del'} fondo común`, `/#/g/${g.id}`);
  return { id };
}
export function deletePoolMove(user, id) {
  const p = db.prepare('SELECT * FROM pool_moves WHERE id=?').get(id); if (!p) return { id, gone: true };
  const g = loadGroup(p.group_id); const me = myMember(g.id, user); assertWritable(g); canEdit(me, p.created_by, user);
  db.prepare('DELETE FROM pool_moves WHERE id=?').run(p.id); return { id: p.id };
}
export function createSettlement(user, groupId, input) {
  const g = loadGroup(groupId); myMember(g.id, user); assertWritable(g);
  const x = parse(settlementSchema, input); const f = memberIn(g.id, x.from_member); const t = memberIn(g.id, x.to_member);
  if (f.id === t.id) throw bad('Origen y destino son el mismo');
  const id = Number(db.prepare('INSERT INTO settlements(group_id,from_member,to_member,amount,date,note,created_by) VALUES(?,?,?,?,?,?,?)').run(g.id, f.id, t.id, x.amount, x.date, x.note, user.id).lastInsertRowid);
  notify(groupUsers(g.id, user.id), 'settlement', g.name, `${f.name} paga ${fm(x.amount, g.currency)} a ${t.name}`, `/#/g/${g.id}`);
  return { id };
}
export function deleteSettlement(user, id) {
  const s = db.prepare('SELECT * FROM settlements WHERE id=?').get(id); if (!s) return { id, gone: true };
  const g = loadGroup(s.group_id); const me = myMember(g.id, user); assertWritable(g); canEdit(me, s.created_by, user);
  db.prepare('DELETE FROM settlements WHERE id=?').run(s.id); return { id: s.id };
}
