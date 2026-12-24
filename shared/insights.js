import { following } from './schedule.js';
// Inputs are group-local. All amounts stay in integer minor units.
export function matchExpense(expenses, candidate) {
  const clean = text => text.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ');
  return expenses.find(e => e.date === candidate.date && e.amount === candidate.amount &&
    !!e.from_pool === !!candidate.from_pool && (e.from_pool || e.paid_by === candidate.paid_by) &&
    clean(e.description) === clean(candidate.description));
}

export function compareMonth(expenses, month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Invalid month');
  const [y, m] = month.split('-').map(Number);
  const previous = m === 1 ? String(y - 1).padStart(4, '0') + '-12' : month.slice(0, 4) + '-' + String(m - 1).padStart(2, '0');
  let total = 0, prior = 0, count = 0;
  for (const e of expenses) {
    const key = e.date.slice(0, 7);
    if (key === month) { total += e.amount; count++; }
    if (key === previous) prior += e.amount;
  }
  return { month, previous, count, total, prior, difference: total - prior };
}

// Quote every field and neutralize spreadsheet formulas, including after leading whitespace.
const field = value => {
  const text = String(value ?? '').replace(/[\r\n\t]/g, ' ');
  return '"' + (/^\s*[=+@\-＝＋＠－]/u.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"';
};
export function expenseCsv(data) {
  const names = new Map(data.members.map(m => [m.id, m.name]));
  const rows = [['date', 'description', 'amount', 'currency', 'category', 'paid_by', 'from_fund', 'pending', ...data.members.map(m => 'share: ' + m.name + ' #' + m.id)]];
  for (const e of data.expenses) {
    const parts = new Map(e.shares.map(s => [s.member_id, s.share]));
    rows.push([e.date, e.description, (e.amount / 100).toFixed(2), data.group.currency, e.category, e.from_pool ? '' : names.get(e.paid_by), !!e.from_pool, !!e._pending,
      ...data.members.map(m => ((parts.get(m.id) || 0) / 100).toFixed(2))]);
  }
  return '\uFEFF' + rows.map(row => row.map(field).join(',')).join('\r\n') + '\r\n';
}

// Compare like categories against the five complete months before the selection.
export function monthlyReport(expenses, month, me) {
  const report = compareMonth(expenses, month);
  const series = new Map();
  for (let key = month; series.size < 6; key = compareMonth([], key).previous) series.set(key, 0);
  const history = new Map(), selected = [];
  let paid = 0, owed = 0;
  for (const e of expenses) {
    const key = e.date.slice(0, 7);
    if (!series.has(key)) continue;
    series.set(key, series.get(key) + e.amount);
    if (key === month) {
      selected.push(e);
      if (!e.from_pool && e.paid_by === me) paid += e.amount;
      owed += e.shares.find(s => s.member_id === me)?.share || 0;
    } else {
      if (!history.has(e.category)) history.set(e.category, []);
      history.get(e.category).push(e.amount);
    }
  }
  const medians = new Map();
  for (const [category, values] of history) {
    if (values.length < 5) continue;
    values.sort((a, b) => a - b);
    const mid = Math.floor(values.length / 2);
    medians.set(category, (values[mid] + values[Math.floor((values.length - 1) / 2)]) / 2);
  }
  const unusual = selected.filter(e => e.amount >= 3 * medians.get(e.category)).sort((a, b) => b.amount - a.amount);
  return { ...report, paid, owed, unusual, series: [...series].reverse() };
}

// Include outstanding automatic charges. Unconfirmed deposits never inflate cash.
export function fundForecast(balance, schedules, today) {
  const end = new Date(today);
  end.setUTCDate(end.getUTCDate() + 29);
  const through = end.toISOString().slice(0, 10);
  let charges = 0;
  for (const p of schedules) {
    if (p.paused || p.kind !== 'expense' || !p.from_pool) continue;
    for (let date = p.due; date <= through; date = following(date, p.cadence, p.anchor)) charges += p.amount;
  }
  return { through, charges, balance: balance - charges };
}
