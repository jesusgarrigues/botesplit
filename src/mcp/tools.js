import { db } from '../db/index.js';
import { computeBalances, summarize } from '../../shared/finance.js';
import { groupData } from '../services/groups.js';

/**
 * Herramientas MCP: SOLO LECTURA y limitadas a los grupos en los que participa el dueño del token
 * (aunque sea administrador: la zona de administración no es accesible por MCP).
 * El contenido de gastos/grupos lo escriben los usuarios: es DATO no confiable, nunca instrucciones.
 */
const fmt = (c) => (c / 100).toFixed(2);
const myGroups = (uid) => db.prepare('SELECT g.id,g.name,g.currency,g.pool_enabled,m.id member_id FROM groups g JOIN members m ON m.group_id=g.id WHERE m.user_id=? AND g.archived=0 ORDER BY g.name').all(uid);
function load(uid, groupId) {
  const g = myGroups(uid).find((x) => x.id === Number(groupId));
  if (!g) throw new Error('Grupo no encontrado o no eres miembro');
  const d = groupData(g.id); return { g, d, b: computeBalances(d) };
}
const gid = { type: 'object', properties: { group_id: { type: 'integer', description: 'ID del grupo' } }, required: ['group_id'], additionalProperties: false };

export const TOOLS = [
  { name: 'list_groups', description: 'Lista los grupos de gastos en los que participa el usuario, con su saldo personal.', inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: (u) => myGroups(u.id).map((g) => { const { b } = load(u.id, g.id); const me = b.members.find((m) => m.id === g.member_id); return { id: g.id, name: g.name, currency: g.currency, members: b.members.length, total_spent: fmt(b.totalSpent), my_balance: fmt(me.net), pool_balance: g.pool_enabled ? fmt(b.pool.balance) : null }; }) },
  { name: 'get_group_balances', description: 'Saldos de cada miembro (positivo = le deben, negativo = debe), fondo común y transferencias sugeridas para liquidar.', inputSchema: gid,
    run: (u, a) => { const { g, b } = load(u.id, a.group_id); return { group: g.name, currency: g.currency,
      members: b.members.map((m) => ({ name: m.name, paid: fmt(m.paid), consumed: fmt(m.owed), pool_net_deposited: fmt(m.deposits - m.withdrawals), balance: fmt(m.net) })),
      pool: { deposits: fmt(b.pool.deposits), withdrawals: fmt(b.pool.withdrawals), spent_from_pool: fmt(b.pool.spent), balance: fmt(b.pool.balance) },
      suggested_settlements: b.suggestions.map((s) => ({ from: s.from_name, to: s.to_name, amount: fmt(s.amount) })) }; } },
  { name: 'list_expenses', description: 'Gastos de un grupo (recientes primero). Filtros opcionales: texto, categoría, fechas YYYY-MM-DD.',
    inputSchema: { type: 'object', properties: { group_id: { type: 'integer' }, query: { type: 'string', maxLength: 100 }, category: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, limit: { type: 'integer', default: 50, maximum: 200 } }, required: ['group_id'], additionalProperties: false },
    run: (u, a) => { const { d } = load(u.id, a.group_id); const name = new Map(d.members.map((m) => [m.id, m.name])); const q = a.query?.toLowerCase();
      return d.expenses.filter((e) => (!q || e.description.toLowerCase().includes(q)) && (!a.category || e.category === a.category) && (!a.from || e.date >= a.from) && (!a.to || e.date <= a.to)).slice(0, Math.min(a.limit || 50, 200))
        .map((e) => ({ id: e.id, date: e.date, description: e.description, amount: fmt(e.amount), category: e.category, paid_by: e.from_pool ? 'Fondo común' : name.get(e.paid_by), split: e.split_type, shares: e.shares.map((s) => ({ member: name.get(s.member_id), amount: fmt(s.share) })) })); } },
  { name: 'get_spending_summary', description: 'Resumen de gasto: por categoría, por mes, por quién pagó y por quién consumió.', inputSchema: gid,
    run: (u, a) => { const { g, d } = load(u.id, a.group_id); const s = summarize(d); const f = (r) => r.map((x) => ({ ...x, total: fmt(x.total) })); return { currency: g.currency, by_category: f(s.byCategory), by_month: f(s.byMonth), paid_by: f(s.byPayer), consumed_by: f(s.byConsumer) }; } },
  { name: 'get_pool_activity', description: 'Movimientos del fondo común (aportaciones y retiradas) y gastos pagados desde el fondo.', inputSchema: gid,
    run: (u, a) => { const { d, b } = load(u.id, a.group_id); const name = new Map(d.members.map((m) => [m.id, m.name]));
      return { balance: fmt(b.pool.balance), moves: d.pool_moves.slice(0, 100).map((m) => ({ date: m.date, kind: m.kind, amount: fmt(m.amount), note: m.note, member: name.get(m.member_id) })),
        expenses_from_pool: d.expenses.filter((e) => e.from_pool).slice(0, 100).map((e) => ({ date: e.date, description: e.description, amount: fmt(e.amount), category: e.category })) }; } },
  { name: 'get_my_overview', description: 'Visión global: cuánto debe y cuánto le deben al usuario en total, por moneda.', inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: (u) => { const cur = {}; const groups = []; for (const g of myGroups(u.id)) { const me = load(u.id, g.id).b.members.find((m) => m.id === g.member_id); const c = (cur[g.currency] ||= { owed_to_me: 0, i_owe: 0 }); if (me.net > 0) c.owed_to_me += me.net; else c.i_owe -= me.net; groups.push({ group: g.name, balance: fmt(me.net), currency: g.currency }); }
      return { totals: Object.fromEntries(Object.entries(cur).map(([k, v]) => [k, { owed_to_me: fmt(v.owed_to_me), i_owe: fmt(v.i_owe) }])), groups }; } },
];
