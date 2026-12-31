import { compareMonth, expenseCsv } from '/shared/insights.js';
import { $, esc, money, modal, signed, today } from '../ui.js';
import { t, fmtDate, getLocale } from '../i18n.js';

export function insights(v) {
  const month = today().slice(0, 7);
  const months = [...new Set([month, ...v.summary.byMonth.map(r => r.month)])].sort().reverse();
  return `<section class="card trends"><div class="row sb"><h3>${esc(t('By month'))}</h3>
    <button class="ghost sm" id="csv">${esc(t('Export CSV'))}</button></div>
    <select aria-label="${esc(t('By month'))}" id="period">${months.map(m => `<option value="${esc(m)}" ${m === month ? 'selected' : ''}>${esc(monthLabel(m))}</option>`).join('')}</select>
    <div id="comparison" aria-live="polite"></div></section>
    <section class="card"><h3>${esc(t('Members'))}</h3>${v.members.map(m => `<button class="item" data-history="${m.id}"><span class="grow">${esc(m.name)}</span>${signed(m.net, v.group.currency)} <span aria-hidden="true">›</span></button>`).join('')}</section>`;
}
const monthLabel = m => new Date(m + '-01T12:00:00').toLocaleDateString(getLocale(), { month: 'long', year: 'numeric' });

export function bindInsights(v) {
  const cur = v.group.currency;
  const period = $('#period');
  period.onchange = () => {
    const r = compareMonth(v.expenses, period.value);
    const max = Math.max(1, r.total, r.prior);
    const bar = (m, amount) => `<div class="row sb"><span>${esc(monthLabel(m))}</span><b>${money(amount, cur)}</b></div><progress class="bar" max="100" value="${100 * amount / max}" aria-hidden="true"></progress>`;
    $('#comparison').innerHTML = bar(r.month, r.total) + bar(r.previous, r.prior) +
      `<div class="row sb"><span>${esc(t('Difference'))}</span><b>${r.difference > 0 ? '+' : ''}${money(r.difference, cur)}</b></div>`;
  };
  period.onchange();
  $('#csv').onclick = () => {
    const a = document.createElement('a');
    a.download = 'botesplit-' + v.group.id + '.csv';
    a.href = URL.createObjectURL(new Blob([expenseCsv(v)], { type: 'text/csv;charset=utf-8' }));
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  };
  for (const m of v.members) {
    $(`[data-history="${m.id}"]`).onclick = () => {
      const rows = [];
      const add = (date, title, detail) => rows.push({ date, title, detail });
      for (const e of v.expenses) {
        const part = e.shares.find(s => s.member_id === m.id);
        const paid = !e.from_pool && e.paid_by === m.id ? e.amount : 0;
        if (paid || part) add(e.date, e.description, t('paid {paid} · consumed {owed}', { paid: money(paid, cur), owed: money(part?.share || 0, cur) }));
      }
      for (const p of v.pool_moves) if (p.member_id === m.id) add(p.date, p.kind === 'deposit' ? t('Deposit') : t('Withdraw'), money(p.amount, cur));
      const name = id => v.members.find(x => x.id === id)?.name || '?';
      for (const s of v.settlements) {
        if (![s.from_member, s.to_member, s.actual_payer].includes(m.id)) continue;
        const parties = s.actual_payer && s.actual_payer !== s.from_member
          ? t('{from} paid {to} for {debtor}', { from: name(s.actual_payer), to: name(s.to_member), debtor: name(s.from_member) })
          : name(s.from_member) + ' → ' + name(s.to_member);
        const label = s.kind === 'forgive' ? t('Forgive debt') : s.kind === 'gift' ? t('Gift') : s.kind === 'advance' ? t('Advance') : t('Payments');
        add(s.date, label, parties + ' · ' + money(s.amount, cur));
      }
      rows.sort((a, b) => b.date.localeCompare(a.date));
      modal(m.name, `<div class="row sb"><b>${esc(t('Balances'))}</b>${signed(m.net, cur)}</div>
        <h3>${esc(t('Movements'))}</h3>${rows.map(r => `<div class="history-entry"><small>${esc(fmtDate(r.date))}</small><b>${esc(r.title)}</b><span>${esc(r.detail)}</span></div>`).join('') || '—'}`);
    };
  }
}
