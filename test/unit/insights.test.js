import test from 'node:test';
import assert from 'node:assert/strict';
import { matchExpense, compareMonth, expenseCsv } from '../../shared/insights.js';

const e = { date: '2026-01-03', description: '  Food   shop ', paid_by: 1, amount: 1250, shares: [{ member_id: 1, share: 1250 }] };
test('duplicates require the same payer, day, amount and normalized description', () => {
  assert.equal(matchExpense([e], { ...e, description: 'food shop' }), e);
  for (const change of [{ from_pool: true }, { amount: 1 }, { paid_by: 2 }, { date: '2026-01-01' }]) assert.equal(matchExpense([e], { ...e, ...change }), undefined);
});
test('calendar comparison crosses January and does not skip empty months', () => {
  const rows = [e, { ...e, date: '2025-12-30', amount: 1900 }];
  assert.equal(compareMonth(rows, '2026-01').difference, -650);
  assert.equal(compareMonth(rows, '2026-03').prior, 0);
  assert.throws(() => compareMonth(rows, '2026-13'));
});
test('CSV preserves shares and neutralizes spreadsheet formulas', () => {
  const csv = expenseCsv({ group: { currency: 'EUR' }, members: [{ name: '@Ana', id: 1 }], expenses: [{ ...e, description: ' =1,"a"' }] });
  assert.ok(csv.includes('"\' =1,""a"""'));
  assert.ok(csv.includes('"\'@Ana"'));
  assert.ok(csv.endsWith('"12.50"\r\n'));
});
