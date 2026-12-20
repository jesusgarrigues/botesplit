import test from 'node:test';
import assert from 'node:assert/strict';
import { computeShares, computeBalances, suggestSettlements, summarize, FinanceError } from '../../shared/finance.js';

const P = (...ids) => ids.map((member_id) => ({ member_id }));

test('reparto igual: suma exacta y el resto va a los primeros', () => {
  const s = computeShares('equal', 10000, P(1, 2, 3));
  assert.deepEqual(s.map((x) => x.share), [3334, 3333, 3333]);
});
test('reparto: siempre suma el total (propiedad, 2000 casos aleatorios)', () => {
  for (let i = 0; i < 2000; i++) {
    const total = 1 + Math.floor(Math.random() * 1_000_000); const n = 1 + Math.floor(Math.random() * 9);
    const ids = [...Array(n).keys()].map((k) => k + 1);
    for (const type of ['equal', 'shares']) {
      const parts = ids.map((member_id) => ({ member_id, value: 1 + Math.floor(Math.random() * 5) }));
      const out = computeShares(type, total, parts);
      assert.equal(out.reduce((a, x) => a + x.share, 0), total); assert.ok(out.every((x) => x.share >= 0));
    }
  }
});
test('porcentaje debe sumar 100 y exacto debe sumar el total', () => {
  assert.throws(() => computeShares('percent', 1000, [{ member_id: 1, value: 50 }, { member_id: 2, value: 40 }]), FinanceError);
  assert.deepEqual(computeShares('percent', 1000, [{ member_id: 1, value: 25 }, { member_id: 2, value: 75 }]).map((x) => x.share), [250, 750]);
  assert.throws(() => computeShares('exact', 1000, [{ member_id: 1, value: 999 }]), FinanceError);
});
test('entradas inválidas se rechazan', () => {
  for (const [t, a, p] of [['equal', 0, P(1)], ['equal', -5, P(1)], ['equal', 10.5, P(1)], ['equal', 100, []], ['equal', 100, P(1, 1)], ['raro', 100, P(1)], ['shares', 100, [{ member_id: 1, value: -1 }]], ['shares', 100, [{ member_id: 1, value: 0 }]]])
    assert.throws(() => computeShares(t, a, p), FinanceError, `${t} ${a}`);
});
const members = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }, { id: 3, name: 'C' }];
test('saldos: suman 0 con el fondo como participante y las sugerencias los dejan en 0', () => {
  const data = { members,
    expenses: [{ amount: 9000, paid_by: 1, from_pool: false, category: 'comida', date: '2026-01-05', shares: computeShares('equal', 9000, P(1, 2, 3)) }, { amount: 3000, paid_by: null, from_pool: true, category: 'ocio', date: '2026-02-01', shares: computeShares('equal', 3000, P(1, 2, 3)) }],
    pool_moves: [{ member_id: 2, kind: 'deposit', amount: 6000 }, { member_id: 3, kind: 'deposit', amount: 2000 }], settlements: [{ from_member: 3, to_member: 1, amount: 500 }] };
  const b = computeBalances(data);
  assert.equal(b.members.reduce((a, m) => a + m.net, 0), b.pool.balance); // miembros suman el saldo del fondo
  assert.equal(b.pool.balance, 5000);
  // aplicar todas las sugerencias deja a todos a cero
  const net = new Map(b.members.map((m) => [m.id, m.net])); net.set('pool', -b.pool.balance);
  for (const s of b.suggestions) { net.set(s.from, net.get(s.from) + s.amount); net.set(s.to, net.get(s.to) - s.amount); }
  assert.ok([...net.values()].every((v) => v === 0));
});
test('sugerencias: nadie se paga a sí mismo y no hay importes ≤ 0', () => {
  const m = [{ id: 1, name: 'A', net: 700 }, { id: 2, name: 'B', net: -300 }, { id: 3, name: 'C', net: -400 }];
  const s = suggestSettlements(m, { balance: 0, deposits: 0, spent: 0 });
  assert.equal(s.length, 2); assert.ok(s.every((x) => x.from !== x.to && x.amount > 0));
});
test('resumen por categoría/mes/pagador/consumidor', () => {
  const r = summarize({ members, expenses: [{ amount: 1000, paid_by: 1, from_pool: false, category: 'comida', date: '2026-01-05', shares: [{ member_id: 1, share: 1000 }] }, { amount: 500, paid_by: null, from_pool: true, category: 'ocio', date: '2026-02-01', shares: [{ member_id: 2, share: 500 }] }] });
  assert.deepEqual(r.byMonth.map((x) => x.month), ['2026-01', '2026-02']); assert.equal(r.byPayer.find((x) => x.name === 'Fondo común').total, 500);
});
