import { $, $$, api, confirmBox, esc, fromCents, guard, modal, money, toast, today } from '../ui.js';
import { fmtDate, t } from '../i18n.js';
import { firstDue, localDay } from '/shared/schedule.js';
import { readBudgets } from './budget.js';

const label = cadence => cadence === 'monthly' ? t('Monthly') : t('Weekly');
const member = (v, id) => v.members.find(m => m.id === id)?.name || '—';
const title = (v, p) => p.kind === 'expense' ? p.description : t('Deposit') + ' · ' + member(v, p.member_id);
const amount = (v, p) => money(p.amount, v.group.currency);
const endpoint = v => '/api/groups/' + v.group.id;

export function plansPanel(v, edit, fund) {
  const g = v.group, goal = g.savings_goal;
  const balance = v.pool.balance;
  const rows = (v.schedules || []).filter(p => !fund || p.kind === 'deposit');
  const goalCard = fund && (edit || goal) ? `<section class="card budget-panel">
    <div class="row sb"><h3>${esc(t('Savings goal'))}</h3>${edit ? `<button id="goal" class="ghost sm">${esc(goal ? t('Settings') : t('Add'))}</button>` : ''}</div>
    ${goal ? `<div class="budget-meter"><div><strong>${money(balance, g.currency)} / ${money(goal, g.currency)}</strong>
    <span>${balance >= goal ? '✓ ' + esc(t('Done')) : esc(t('Remaining')) + ' · ' + money(goal - balance, g.currency)}</span></div>
    <progress aria-label="${esc(t('Savings goal'))}" max="${goal}" value="${Math.min(goal, Math.max(0, balance))}"></progress></div>` : ''}
    </section>` : '';
  if (!edit && !rows.length) return goalCard;
  const kind = fund ? 'deposit' : 'expense';
  const canAdd = edit && sources(v, kind).length;
  if (!canAdd && !rows.length) return goalCard;
  return goalCard + `<section class="card budget-panel">
    <div class="row sb"><h3>${esc(t('Recurring'))}</h3>${canAdd ? `<button id="repeat" class="ghost sm" data-kind="${kind}">+ ${esc(fund ? t('Deposit') : t('Expense'))}</button>` : ''}</div>
    ${rows.map(p => {
      const due = !p.paused && p.kind === 'deposit' && p.due <= localDay(p.zone);
      return `<div class="plan-row" data-plan="${p.id}"><div class="row sb"><b>${esc(title(v, p))}</b><strong>${amount(v, p)}</strong></div>
        <p class="muted small">${esc(label(p.cadence))} · ${esc(fmtDate(p.due))} · ${esc(p.paused ? t('Paused') : p.kind === 'expense' ? t('Automatic') : t('Confirm receipt of funds'))}</p>
        ${edit ? `<div class="plan-buttons">${due ? `<button class="sm" data-action="confirm">${esc(t('Confirm receipt of funds'))}</button>` : ''}
        ${!p.paused ? `<button class="sm ghost" data-action="skip">${esc(t('Skip once'))}</button>` : ''}
        <button class="sm ghost" data-action="remove">${esc(t('Remove'))}</button></div>` : ''}</div>`;
    }).join('')}</section>`;
}

function sources(v, kind) {
  const list = kind === 'expense' ? v.expenses : v.pool_moves.filter(p => p.kind === 'deposit');
  return list.filter(e => !e._pending && !(v.schedules || []).some(p => p.kind === kind && p.source_id === e.id));
}

function repeat(v, kind, refresh) {
  const choices = sources(v, kind);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const isExpense = kind === 'expense';
  modal(t('Recurring'), `<form id="schedule">
    <label>${esc(isExpense ? t('Expense') : t('Deposit'))}<select name="source">${choices.map((e, i) =>
      `<option value="${i}">${esc(isExpense ? e.description : member(v, e.member_id))} · ${amount(v, e)} · ${esc(fmtDate(e.date))}</option>`).join('')}</select></label>
    <label>${esc(t('Recurring'))}<select name="cadence"><option value="monthly">${esc(t('Monthly'))}</option><option value="weekly">${esc(t('Weekly'))}</option></select></label>
    <label>${esc(t('Next date'))} · ${esc(zone)}<input name="due" type="date" required></label>
    <p class="small" id="split-preview"></p>
    <p class="warn small">${esc(isExpense ? t('Expenses repeat automatically with the same split.') : t('Deposits count only after confirmation.'))}</p>
    <button class="block">${esc(t('Save'))}</button></form>`, (body, close) => {
    const f = $('form', body);
    const selected = () => choices[Number(f.source.value)];
    const sync = () => {
      const e = selected();
      f.due.min = e.date >= today() ? new Date(Date.parse(e.date) + 86400000).toISOString().slice(0, 10) : today();
      f.due.value = firstDue(e.date, f.cadence.value, today());
      $('#split-preview', body).textContent = isExpense ? [t('Paid by') + ' · ' + (e.from_pool ? t('Common fund') : member(v, e.paid_by)),
        ...e.shares.map(s => member(v, s.member_id) + ' · ' + money(s.share, v.group.currency))].join('\n') : e.note || '';
    };
    f.source.onchange = f.cadence.onchange = sync;
    sync();
    f.onsubmit = guard(async ev => {
      ev.preventDefault();
      const e = selected();
      await api('POST', endpoint(v) + '/plans', { kind, source: e.id, version: e.version, cadence: f.cadence.value, due: f.due.value, zone });
      close(); toast(t('Saved')); await refresh();
    });
  });
}

export function bindPlans(v, refresh) {
  const g = v.group;
  $('#goal')?.addEventListener('click', () => modal(t('Savings goal'), `<form>
    <label>${esc(t('Amount ({currency})', { currency: g.currency }))}<input inputmode="decimal" data-budget="goal" value="${g.savings_goal ? fromCents(g.savings_goal) : ''}"></label>
    <p></p><button class="block">${esc(t('Save'))}</button>
    ${g.savings_goal ? `<button type="button" class="ghost block" id="clear-goal">${esc(t('Remove'))}</button>` : ''}</form>`, (body, close) => {
    const save = async amount => {
      await api('PUT', endpoint(v) + '/goal', { amount });
      close(); toast(t('Saved')); await refresh();
    };
    $('form', body).onsubmit = guard(async ev => {
      ev.preventDefault();
      const { goal } = readBudgets(ev.target);
      if (!goal) throw new Error(t('Invalid amount'));
      await save(goal);
    });
    $('#clear-goal', body)?.addEventListener('click', guard(() => save(null)));
  }));
  $('#repeat')?.addEventListener('click', e => repeat(v, e.currentTarget.dataset.kind, refresh));
  $$('[data-plan] [data-action]').forEach(btn => {
    btn.onclick = guard(async () => {
      const p = v.schedules.find(x => x.id === Number(btn.closest('[data-plan]').dataset.plan));
      const action = btn.dataset.action;
      if (!await confirmBox([btn.textContent, title(v, p), amount(v, p), fmtDate(p.due)].join(' · '))) return;
      await api('POST', endpoint(v) + '/plans/' + p.id, { due: p.due, action });
      await refresh();
    });
  });
}
