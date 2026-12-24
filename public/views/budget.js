import { $, $$, api, esc, modal, money, fromCents, CAT_NAME, CAT_ICON, toast } from '../ui.js';
import { t } from '../i18n.js';
import { CATEGORIES } from '/shared/finance.js';

export function budgetField(key = 'total', amount) {
  const title = key === 'total' ? t('Budget') : CAT_NAME()[key];
  return `<label class="budget-field"><span>${esc(title)}</span>
    <input data-budget="${key}" inputmode="decimal" placeholder="${esc(t('(optional)'))}" value="${amount ? fromCents(amount) : ''}"></label>`;
}

export function readBudgets(form) {
  const limits = {};
  for (const input of $$('[data-budget]', form)) {
    const raw = input.value.trim().replace(',', '.');
    if (!raw) continue;
    const value = Math.round(Number(raw) * 100);
    if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(raw) || value <= 0) {
      input.focus();
      throw new Error(t('Invalid amount'));
    }
    limits[input.dataset.budget] = value;
  }
  return limits;
}

export function meter(limit, used, currency, label = t('Budget')) {
  if (!limit) return '';
  const left = limit - used;
  const percent = Math.floor(used * 100 / limit);
  const near = left >= 0 && percent >= 80;
  return `<div class="budget-meter ${left < 0 ? 'over' : near ? 'near' : ''}">
    <div><b>${esc(label)}</b><span>${money(used, currency)} / ${money(limit, currency)}</span></div>
    <progress max="${limit}" value="${Math.min(limit, used)}" aria-label="${esc(label)}"></progress>
    <div><strong>${near ? esc(t('Near budget limit')) + ' · ' : ''}${esc(left < 0 ? t('Over budget') : t('Remaining'))} · ${money(Math.abs(left), currency)}</strong><span>${percent}%</span></div>
  </div>`;
}

export function budgetPanel(v, edit) {
  const { budgets = {}, currency } = v.group;
  const categories = CATEGORIES.filter(k => budgets[k]);
  if (!edit && !categories.length && !budgets.total) return '';
  return `<section class="card budget-panel">
    <div class="row sb"><h3>${esc(t('Budget'))}</h3>${edit ? `<button id="edit-budget" class="ghost sm">${esc(t('Settings'))}</button>` : ''}</div>
    ${meter(budgets.total, v.totalSpent, currency)}
    ${categories.map(k => meter(budgets[k], v.summary.byCategory.find(r => r.category === k)?.total || 0, currency, CAT_ICON[k] + ' ' + CAT_NAME()[k])).join('')}
  </section>`;
}

export function editBudget(group, refresh) {
  const limits = group.budgets || {};
  modal(t('Budget') + ' · ' + group.currency, `<form id="limits">
    ${budgetField('total', limits.total)}
    <h3>${esc(t('By category'))}</h3>
    ${CATEGORIES.map(k => budgetField(k, limits[k])).join('')}
    <p role="alert" class="neg"></p><button class="block">${esc(t('Save'))}</button></form>`, (body, close) => {
    const form = $('form', body), submit = $('button', form);
    form.onsubmit = async ev => {
      ev.preventDefault();
      submit.disabled = true;
      try {
        await api('PATCH', '/api/groups/' + group.id, { budgets: readBudgets(form) });
        close(); toast(t('Saved')); await refresh();
      } catch (e) { $('[role=alert]', form).textContent = e.message; }
      finally { submit.disabled = false; }
    };
  });
}
