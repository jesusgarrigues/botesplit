import { db } from '../db/index.js';
import { bad, conflict, HttpError, notFound } from '../lib/errors.js';
import { isoDate, parse, z } from '../lib/validate.js';
import { createExpense, createPoolMove, prepareExpense } from './ledger.js';
import { loadGroup, requireGroupAdmin } from './groups.js';
import { anchorFor, following, localDay } from '../../shared/schedule.js';

const schema = z.object({
  kind: z.enum(['expense', 'deposit']), source: z.number().int().positive(),
  version: z.number().int().positive().optional(), cadence: z.enum(['monthly', 'weekly']),
  due: isoDate, zone: z.string().min(1).max(80),
});

function admin(user, groupId) {
  requireGroupAdmin(groupId, user);
  const g = loadGroup(groupId);
  if (g.archived) throw bad('The group is archived (read-only)');
  return g;
}

export function schedule(user, groupId, input) {
  const g = admin(user, groupId);
  const b = parse(schema, input);
  let today;
  try { today = localDay(b.zone); } catch { throw bad('Invalid date'); }
  if (b.due < today || b.due > '9998-12-31') throw bad('Invalid date');
  let payload, sourceDate;
  if (b.kind === 'expense') {
    const e = db.prepare('SELECT * FROM expenses WHERE group_id=? AND id=?').get(groupId, b.source);
    if (!e) throw notFound();
    if (e.version !== b.version) throw conflict();
    if (b.due <= e.date) throw bad('Invalid date');
    sourceDate = e.date;
    const parts = db.prepare('SELECT member_id,share AS value FROM shares WHERE expense_id=?').all(e.id);
    payload = { amount: e.amount, description: e.description, category: e.category, paid_by: e.paid_by,
      from_pool: !!e.from_pool, split_type: 'exact', parts };
    prepareExpense(g, { ...payload, date: b.due });
  } else {
    if (!g.pool_enabled) throw bad('This group does not use a common fund');
    const p = db.prepare("SELECT * FROM pool_moves WHERE group_id=? AND id=? AND kind='deposit'").get(groupId, b.source);
    if (!p) throw notFound();
    if (b.due <= p.date) throw bad('Invalid date');
    sourceDate = p.date;
    payload = { member_id: p.member_id, amount: p.amount, kind: 'deposit', note: p.note };
  }
  const result = db.prepare(`INSERT INTO schedules(group_id,author,kind,source_id,cadence,anchor,due,zone,payload)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(group_id,kind,source_id) DO NOTHING`)
    .run(groupId, user.id, b.kind, b.source, b.cadence, anchorFor(sourceDate, b.cadence, b.due), b.due, b.zone, JSON.stringify(payload));
  if (!result.changes) throw conflict();
  return { id: Number(result.lastInsertRowid) };
}

export function plans(groupId) {
  return db.prepare('SELECT id,kind,source_id,due,cadence,anchor,zone,payload,paused FROM schedules WHERE group_id=? ORDER BY due,id').all(groupId)
    .map(({ payload, ...p }) => {
      const x = JSON.parse(payload);
      return { ...p, from_pool: !!x.from_pool, amount: x.amount, description: x.description || x.note, member_id: x.member_id };
    });
}

// The cursor and ledger entry commit together. Stale browser confirmations cannot
// apply to a later period, even if a response was lost on a mobile connection.
function advance(p) {
  const next = following(p.due, p.cadence, p.anchor);
  if (!db.prepare('UPDATE schedules SET due=? WHERE id=? AND due=? AND paused=0').run(next, p.id, p.due).changes) throw conflict();
}

export function updatePlan(user, groupId, id, action, due) {
  admin(user, groupId);
  const p = db.prepare('SELECT * FROM schedules WHERE group_id=? AND id=?').get(groupId, id);
  if (!p) throw notFound();
  if (p.due !== due) throw conflict();
  if (action === 'remove') db.prepare('DELETE FROM schedules WHERE id=?').run(id);
  else if (action === 'skip') advance(p);
  else if (action === 'confirm' && p.kind === 'deposit' && p.due <= localDay(p.zone))
    return createPoolMove(user, groupId, { ...JSON.parse(p.payload), date: p.due }, () => advance(p));
  else throw bad('Invalid request');
  return { ok: true };
}

export function runScheduled(now = new Date()) {
  const rows = db.prepare(`SELECT * FROM schedules WHERE kind='expense' AND paused=0 AND due<=?
    ORDER BY due,id`).all(new Date(now.getTime() + 86400000).toISOString().slice(0, 10));
  for (const p of rows) {
    if (p.due > localDay(p.zone, now)) continue;
    try {
      const u = db.prepare('SELECT id, display_name FROM users WHERE id=? AND disabled=0').get(p.author);
      if (!u) throw notFound();
      admin(u, p.group_id);
      createExpense(u, p.group_id, { ...JSON.parse(p.payload), date: p.due }, () => advance(p));
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      db.prepare('UPDATE schedules SET paused=1 WHERE id=? AND due=?').run(p.id, p.due);
    }
  }
}
