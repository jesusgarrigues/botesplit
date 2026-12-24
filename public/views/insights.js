import { monthlyReport, fundForecast, expenseCsv } from '/shared/insights.js';
import { $, esc, money, modal, signed, today } from '../ui.js';
import { t, fmtDate, getLocale } from '../i18n.js';

function forecast(v) {
  if (!v.group.pool_enabled || !v.schedules) return '';
  const f = fundForecast(v.pool.balance, v.schedules, today());
  const cur = v.group.currency;
  return `<section class="card fund-outlook">
    <div class="small muted">${esc(t('Fund forecast'))} · ${esc(fmtDate(f.through))}</div>
    <div class="trend-total ${f.balance < 0 ? 'neg' : ''}">${money(f.balance, cur)}</div>
    <div class="row sb"><span>${esc(t('Common fund'))}</span><b>${money(v.pool.balance, cur)}</b></div>
    <div class="row sb"><span>${esc(t('Expenses'))} · ${esc(t('Automatic'))}</span><b>${money(-f.charges || 0, cur)}</b></div></section>`;
}

export function insights(v) {
  const month = today().slice(0, 7);
  const months = [...new Set([month, ...v.summary.byMonth.map(r => r.month)])].sort().reverse();
  return `<section class="card trends"><div class="row sb"><h3>${esc(t('By month'))}</h3>
    <button class="ghost sm" id="csv">${esc(t('Export CSV'))}</button></div>
    <select aria-label="${esc(t('By month'))}" id="period">${months.map(m => `<option value="${esc(m)}" ${m === month ? 'selected' : ''}>${esc(monthLabel(m))}</option>`).join('')}</select>
    <div id="comparison" aria-live="polite"></div></section>
    ${forecast(v)}<section class="card"><h3>${esc(t('Members'))}</h3>${v.members.map(m => `<button class="item" data-history="${m.id}"><span class="grow">${esc(m.name)}</span>${signed(m.net, v.group.currency)} <span aria-hidden="true">›</span></button>`).join('')}</section>`;
}
const monthLabel = m => new Date(m + '-01T12:00:00').toLocaleDateString(getLocale(), { month: 'long', year: 'numeric' });

export function bindInsights(v) {
  const cur = v.group.currency;
  const period = $('#period');
  period.onchange = () => {
    const r = monthlyReport(v.expenses, period.value, v.me);
    const max = Math.max(1, ...r.series.map(([, value]) => value));
    const short = new Intl.DateTimeFormat(getLocale(), { month: 'short' });
    const delta = r.prior ? new Intl.NumberFormat(getLocale(), { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' }).format(r.difference / r.prior) : '';
    $('#comparison').innerHTML = `
      <div class="trend-total">${money(r.total, cur)}</div>
      <div class="small muted">${esc(t('Difference'))} · ${esc(monthLabel(r.previous))} · ${r.difference > 0 ? '+' : ''}${money(r.difference, cur)} ${esc(delta)}</div>
      <div class="month-chart">${r.series.map(([key, value]) => `<button type="button" data-month="${key}" aria-pressed="${key === r.month}" aria-label="${esc(monthLabel(key))} · ${money(value, cur)}">
        <span><i style="height:${value ? Math.max(4, value * 100 / max) : 0}%"></i></span>${esc(short.format(new Date(key + '-01T12:00:00')))}</button>`).join('')}</div>
      <div class="personal-month"><b>${esc(v.members.find(m => m.id === v.me)?.name || t('(you)'))}</b>
      <div>${esc(t('paid {paid} · consumed {owed}', { paid: money(r.paid, cur), owed: money(r.owed, cur) }))}</div></div>
      ${r.unusual.length ? `<details class="outliers"><summary class="warn">${esc(t('Unusual expenses'))} (${r.unusual.length})</summary>
        <p class="small muted">${esc(t('At least 3× the category median over the previous five months.'))}</p>
        ${r.unusual.map(e => `<div class="row sb"><span>${esc(e.description)} · ${esc(fmtDate(e.date))}</span><b>${money(e.amount, cur)}</b></div>`).join('')}</details>` : ''}`;
    for (const button of $('#comparison').querySelectorAll('[data-month]')) {
      button.onclick = () => {
        const key = button.dataset.month;
        if (![...period.options].some(o => o.value === key)) period.add(new Option(monthLabel(key), key));
        period.value = key;
        period.onchange();
        period.focus({ preventScroll: true });
      };
    }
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
