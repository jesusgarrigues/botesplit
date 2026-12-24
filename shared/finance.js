// PURE financial logic (no I/O). It runs identically on the server and in the browser,
// so balances computed offline match the server's exactly.
// All amounts are integers in minor units (cents).

export const CATEGORIES = ['food', 'groceries', 'transport', 'lodging', 'leisure', 'home', 'health', 'shopping', 'travel', 'other'];
export const SPLIT_TYPES = ['equal', 'shares', 'percent', 'exact'];

export class FinanceError extends Error {}
const fail = (m) => { throw new FinanceError(m); };

/** Splits `total` among the parts and returns [{member_id, share}] summing EXACTLY to total (largest-remainder method). */
export function computeShares(type, total, parts) {
  if (!Number.isInteger(total) || total <= 0) fail('Amount must be greater than 0');
  if (!Array.isArray(parts) || parts.length === 0) fail('Select at least one participant');
  if (new Set(parts.map((p) => p.member_id)).size !== parts.length) fail('Duplicate participant');
  if (type === 'exact') {
    const out = parts.map((p) => ({ member_id: p.member_id, share: Number(p.value) }));
    if (out.some((o) => !Number.isInteger(o.share) || o.share < 0)) fail('Invalid amount');
    if (out.reduce((a, o) => a + o.share, 0) !== total) fail('The amounts do not add up to the expense total');
    return out;
  }
  if (!SPLIT_TYPES.includes(type)) fail('Unknown split type');
  const weights = type === 'equal' ? parts.map(() => 1) : parts.map((p) => Number(p.value));
  if (weights.some((w) => !Number.isFinite(w) || w < 0)) fail('Invalid split');
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) fail('Invalid split');
  if (type === 'percent' && Math.abs(sum - 100) > 0.01) fail('Percentages must add up to 100');
  const raw = weights.map((w) => (total * w) / sum);
  const out = raw.map(Math.floor);
  let rest = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; rest > 0; k = (k + 1) % order.length, rest--) out[order[k][1]]++;
  return parts.map((p, i) => ({ member_id: p.member_id, share: out[i] }));
}

/**
 * Group balances. net > 0: is owed; net < 0: owes. The common fund is just another participant
 * (its balance is -(fund balance)), so all balances always add up to 0.
 * data = { members:[{id,...}], expenses:[{amount,paid_by,from_pool,shares:[{member_id,share}]}],
 *          pool_moves:[{member_id,kind,amount}], settlements:[{from_member,to_member,amount}] }
 */
export function computeBalances(data) {
  const m = new Map(data.members.map((x) => [x.id, { ...x, paid: 0, owed: 0, deposits: 0, withdrawals: 0, sent: 0, received: 0, adjustment: 0 }]));
  const at = (id) => m.get(id);
  let poolSpent = 0; let totalSpent = 0;
  for (const e of data.expenses) {
    totalSpent += e.amount;
    if (e.from_pool) poolSpent += e.amount; else if (at(e.paid_by)) at(e.paid_by).paid += e.amount;
    for (const s of e.shares) if (at(s.member_id)) at(s.member_id).owed += s.share;
  }
  for (const p of data.pool_moves) if (at(p.member_id)) at(p.member_id)[p.kind === 'deposit' ? 'deposits' : 'withdrawals'] += p.amount;
  for (const s of data.settlements) {
    const from = at(s.from_member), to = at(s.to_member);
    if (s.kind === 'forgive') {
      if (from) from.adjustment += s.amount;
      if (to) to.adjustment -= s.amount;
      continue;
    }
    const payer = at(s.actual_payer) || from;
    if (payer) payer.sent += s.amount;
    if (to) to.received += s.amount;
    if (s.kind === 'gift' && payer && from) {
      payer.adjustment -= s.amount;
      from.adjustment += s.amount;
    }
  }
  const members = [...m.values()].map((x) => ({ ...x, net: x.adjustment + x.deposits - x.withdrawals + x.paid + x.sent - x.received - x.owed }));
  const deposits = members.reduce((a, x) => a + x.deposits, 0);
  const withdrawals = members.reduce((a, x) => a + x.withdrawals, 0);
  const pool = { deposits, withdrawals, spent: poolSpent, balance: deposits - withdrawals - poolSpent };
  const hasUnits = members.some((x) => x.unit);
  return { members, pool, totalSpent, suggestions: suggestSettlements(members, pool), unit_suggestions: hasUnits ? suggestByUnit(members, pool) : null };
}

/** Greedy transfer plan over nodes { id, name, net }: biggest debtor → biggest creditor. */
function greedy(nodes) {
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

// A zero-sum component of k participants needs at most k-1 transfers.
// Maximize the number of disjoint such components by counting zero-sum
// prefixes in the best ordering. Bound exponential work on mobile.
export function plan(nodes) {
  const active = nodes.filter(n => n.net);
  const fallback = greedy(active);
  if (active.length > 15 || fallback.length <= Math.ceil(active.length / 2) ||
      active.reduce((sum, n) => sum + n.net, 0) !== 0) return fallback;
  const size = 1 << active.length;
  const sum = new Float64Array(size), score = new Uint8Array(size), last = new Uint16Array(size);
  for (let mask = 1; mask < size; mask++) {
    const bit = mask & -mask;
    sum[mask] = sum[mask ^ bit] + active[31 - Math.clz32(bit)].net;
    last[mask] = bit;
    for (let bits = mask; bits; bits &= bits - 1) {
      const pick = bits & -bits;
      if (score[mask ^ pick] > score[mask]) {
        score[mask] = score[mask ^ pick];
        last[mask] = pick;
      }
    }
    if (!sum[mask]) score[mask]++;
  }
  if (active.length - score[size - 1] >= fallback.length) return fallback;
  const out = [], component = [];
  for (let mask = size - 1; mask;) {
    const bit = last[mask];
    component.push(active[31 - Math.clz32(bit)]);
    mask ^= bit;
    if (!sum[mask]) out.push(...greedy(component.splice(0)));
  }
  return out;
}

/** Suggested transfers between people. The common fund is the node 'pool'. */
export function suggestSettlements(members, pool) {
  const nodes = members.map((x) => ({ id: x.id, name: x.name, net: x.net }));
  if (pool.balance !== 0 || pool.deposits || pool.spent) nodes.push({ id: 'pool', name: 'Common fund', net: -pool.balance });
  return plan(nodes);
}

/**
 * Suggested transfers between PAYER UNITS: people who settle together (a couple, a family) are one node, so only one of
 * them pays. `unit` on a member is an opaque household key (null = alone). Each transfer names a representative on each
 * side (the member with the most debt pays, the member who is owed the most receives) and lists everyone in the unit.
 */
export function suggestByUnit(members, pool) {
  const units = new Map();
  for (const m of members) { const k = m.unit ?? `m${m.id}`; if (!units.has(k)) units.set(k, { key: k, members: [], net: 0 }); const u = units.get(k); u.members.push(m); u.net += m.net; }
  const nodes = [...units.values()].map((u) => ({ id: u.key, name: u.members.map((x) => x.name).join(' + '), net: u.net, members: u.members }));
  if (pool.balance !== 0 || pool.deposits || pool.spent) nodes.push({ id: 'pool', name: 'Common fund', net: -pool.balance, members: null });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const rep = (n, dir) => (n.members ? [...n.members].sort((a, b) => dir * (a.net - b.net))[0] : { id: 'pool', name: 'Common fund' });
  return plan(nodes).map((t) => { const f = byId.get(t.from); const to = byId.get(t.to); const fr = rep(f, 1); const tr = rep(to, -1);
    return { from: fr.id, from_name: fr.name, to: tr.id, to_name: tr.name, amount: t.amount, from_unit: f.members ? f.members.map((x) => x.id) : ['pool'], to_unit: to.members ? to.members.map((x) => x.id) : ['pool'], from_label: t.from_name, to_label: t.to_name }; });
}

/** Spending summary by category, month, payer and consumer. */
export function summarize(data) {
  const name = new Map(data.members.map((x) => [x.id, x.name])); const POOL = '\u0000pool';
  const add = (map, key, v) => map.set(key, (map.get(key) || 0) + v);
  const cat = new Map(); const month = new Map(); const payer = new Map(); const cons = new Map();
  for (const e of data.expenses) {
    add(cat, e.category, e.amount); add(month, String(e.date).slice(0, 7), e.amount);
    add(payer, e.from_pool ? POOL : name.get(e.paid_by) ?? '?', e.amount);
    for (const s of e.shares) add(cons, name.get(s.member_id) ?? '?', s.share);
  }
  const rows = (map, k) => [...map].map(([key, total]) => ({ [k]: key, total }));
  const desc = (a, b) => b.total - a.total;
  return { byCategory: rows(cat, 'category').sort(desc), byMonth: rows(month, 'month').sort((a, b) => a.month.localeCompare(b.month)), byPayer: rows(payer, 'name').map((r) => (r.name === POOL ? { name: 'Common fund', total: r.total, pool: true } : r)).sort(desc), byConsumer: rows(cons, 'name').sort(desc) };
}

/** Outstanding group balances in minor units, including archived groups. */
export function balancesByCurrency(groups) {
  const totals = new Map();
  for (const { currency, my_balance: balance } of groups) {
    if (!Number.isSafeInteger(balance)) continue;
    if (!totals.has(currency)) totals.set(currency, { credit: 0, debt: 0 });
    const row = totals.get(currency);
    if (balance > 0) row.credit += balance;
    else row.debt -= balance;
  }
  return totals;
}
