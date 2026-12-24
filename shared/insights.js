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
  const previous = m === 1 ? (y - 1) + '-12' : y + '-' + String(m - 1).padStart(2, '0');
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
