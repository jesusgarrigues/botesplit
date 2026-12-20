// Lógica financiera PURA (sin E/S). Se ejecuta igual en el servidor y en el navegador:
// así los saldos calculados sin conexión coinciden exactamente con los del servidor.
// Todos los importes son enteros en céntimos.

export const CATEGORIES = ['comida', 'supermercado', 'transporte', 'alojamiento', 'ocio', 'casa', 'salud', 'compras', 'viajes', 'otros'];
export const SPLIT_TYPES = ['equal', 'shares', 'percent', 'exact'];

export class FinanceError extends Error {}
const fail = (m) => { throw new FinanceError(m); };

/** Reparte `total` entre partes y devuelve [{member_id, share}] que suman EXACTAMENTE total (método del mayor resto). */
export function computeShares(type, total, parts) {
  if (!Number.isInteger(total) || total <= 0) fail('El importe debe ser mayor que 0');
  if (!Array.isArray(parts) || parts.length === 0) fail('Selecciona al menos un participante');
  if (new Set(parts.map((p) => p.member_id)).size !== parts.length) fail('Participante repetido');
  if (type === 'exact') {
    const out = parts.map((p) => ({ member_id: p.member_id, share: Number(p.value) }));
    if (out.some((o) => !Number.isInteger(o.share) || o.share < 0)) fail('Importe no válido');
    if (out.reduce((a, o) => a + o.share, 0) !== total) fail('Los importes no suman el total del gasto');
    return out;
  }
  if (!SPLIT_TYPES.includes(type)) fail('Tipo de reparto desconocido');
  const weights = type === 'equal' ? parts.map(() => 1) : parts.map((p) => Number(p.value));
  if (weights.some((w) => !Number.isFinite(w) || w < 0)) fail('Reparto no válido');
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) fail('Reparto no válido');
  if (type === 'percent' && Math.abs(sum - 100) > 0.01) fail('Los porcentajes deben sumar 100');
  const raw = weights.map((w) => (total * w) / sum);
  const out = raw.map(Math.floor);
  let rest = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; rest > 0; k = (k + 1) % order.length, rest--) out[order[k][1]]++;
  return parts.map((p, i) => ({ member_id: p.member_id, share: out[i] }));
}

/**
 * Saldos de un grupo. net > 0: le deben; net < 0: debe. El fondo común es un participante más
 * (su saldo es -(balance del fondo)), de modo que la suma de todos los saldos es siempre 0.
 * data = { members:[{id,...}], expenses:[{amount,paid_by,from_pool,shares:[{member_id,share}]}],
 *          pool_moves:[{member_id,kind,amount}], settlements:[{from_member,to_member,amount}] }
 */
export function computeBalances(data) {
  const m = new Map(data.members.map((x) => [x.id, { ...x, paid: 0, owed: 0, deposits: 0, withdrawals: 0, sent: 0, received: 0 }]));
  const at = (id) => m.get(id);
  let poolSpent = 0; let totalSpent = 0;
  for (const e of data.expenses) {
    totalSpent += e.amount;
    if (e.from_pool) poolSpent += e.amount; else if (at(e.paid_by)) at(e.paid_by).paid += e.amount;
    for (const s of e.shares) if (at(s.member_id)) at(s.member_id).owed += s.share;
  }
  for (const p of data.pool_moves) if (at(p.member_id)) at(p.member_id)[p.kind === 'deposit' ? 'deposits' : 'withdrawals'] += p.amount;
  for (const s of data.settlements) { if (at(s.from_member)) at(s.from_member).sent += s.amount; if (at(s.to_member)) at(s.to_member).received += s.amount; }
  const members = [...m.values()].map((x) => ({ ...x, net: x.deposits - x.withdrawals + x.paid + x.sent - x.received - x.owed }));
  const deposits = members.reduce((a, x) => a + x.deposits, 0);
  const withdrawals = members.reduce((a, x) => a + x.withdrawals, 0);
  const pool = { deposits, withdrawals, spent: poolSpent, balance: deposits - withdrawals - poolSpent };
  return { members, pool, totalSpent, suggestions: suggestSettlements(members, pool) };
}

/** Transferencias sugeridas (algoritmo voraz: mayor deudor → mayor acreedor). El fondo es el nodo 'pool'. */
export function suggestSettlements(members, pool) {
  const nodes = members.map((x) => ({ id: x.id, name: x.name, net: x.net }));
  if (pool.balance !== 0 || pool.deposits || pool.spent) nodes.push({ id: 'pool', name: 'Fondo común', net: -pool.balance });
  const debt = nodes.filter((n) => n.net < 0).sort((a, b) => a.net - b.net).map((n) => ({ ...n }));
  const cred = nodes.filter((n) => n.net > 0).sort((a, b) => b.net - a.net).map((n) => ({ ...n }));
  const out = []; let i = 0; let j = 0;
  while (i < debt.length && j < cred.length) {
    const amount = Math.min(-debt[i].net, cred[j].net);
    if (amount > 0) out.push({ from: debt[i].id, from_name: debt[i].name, to: cred[j].id, to_name: cred[j].name, amount });
    debt[i].net += amount; cred[j].net -= amount;
    if (debt[i].net === 0) i++;
    if (cred[j].net === 0) j++;
  }
  return out;
}

/** Resumen de gasto por categoría, mes, pagador y consumidor. */
export function summarize(data) {
  const name = new Map(data.members.map((x) => [x.id, x.name]));
  const add = (map, key, v) => map.set(key, (map.get(key) || 0) + v);
  const cat = new Map(); const month = new Map(); const payer = new Map(); const cons = new Map();
  for (const e of data.expenses) {
    add(cat, e.category, e.amount); add(month, String(e.date).slice(0, 7), e.amount);
    add(payer, e.from_pool ? 'Fondo común' : name.get(e.paid_by) ?? '?', e.amount);
    for (const s of e.shares) add(cons, name.get(s.member_id) ?? '?', s.share);
  }
  const rows = (map, k) => [...map].map(([key, total]) => ({ [k]: key, total }));
  const desc = (a, b) => b.total - a.total;
  return { byCategory: rows(cat, 'category').sort(desc), byMonth: rows(month, 'month').sort((a, b) => a.month.localeCompare(b.month)), byPayer: rows(payer, 'name').sort(desc), byConsumer: rows(cons, 'name').sort(desc) };
}
