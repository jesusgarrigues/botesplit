import test from 'node:test';
import assert from 'node:assert/strict';
import { matchExpense, compareMonth, expenseCsv, monthlyReport, fundForecast } from '../../shared/insights.js';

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

test('monthly report fills gaps, separates personal shares and detects category outliers', () => {
  const history = [100, 100, 100, 200, 9999].map(amount => ({ ...e, amount, date: '2025-08-01', category: 'food' }));
  const high = { ...e, category: 'food', amount: 300, shares: [{ member_id: 1, share: 100 }] };
  const report = monthlyReport([...history, high, { ...e, category: 'other', from_pool: true }], '2026-01', 1);
  assert.deepEqual(report.unusual, [high]);
  assert.equal(report.paid, 300);
  assert.equal(report.owed, 1350);
  assert.equal(report.series.length, 6);
  assert.deepEqual(report.series[4], ['2025-12', 0]);
  assert.deepEqual(monthlyReport([...history.slice(1), high], '2026-01', 1).unusual, []);
});

test('30-day projection excludes deposits, personal payments and paused series', () => {
  const p = { kind: 'expense', amount: 100, from_pool: true, cadence: 'weekly', due: '2026-02-01' };
  const rows = [p, { ...p, kind: 'deposit' }, { ...p, paused: 1 }, { ...p, from_pool: false },
    { ...p, cadence: 'monthly', due: '2026-02-28', anchor: 31 }];
  assert.deepEqual(fundForecast(400, rows, '2026-02-01'), { through: '2026-03-02', charges: 600, balance: -200 });
});
