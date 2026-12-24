// Shared payment editor: amount, date, who pays / who receives, and the payment split across one or several methods.
import { $, $$, esc, state, money, parseMoney, fromCents, today, toast, modal, guard } from '../ui.js';
import { t } from '../i18n.js';
import { methodById } from '/shared/payment-methods.js';

const BUILTIN = () => ({ cash: t('Cash'), bank_transfer: t('Bank transfer'), other: t('Other'), multiple: t('Several methods') });
export const methodLabel = (id) => BUILTIN()[id] || state.config?.payment_methods?.find((m) => m.id === id)?.name || methodById(id)?.name || id;
export const enabledMethods = () => state.config?.payment_methods || [{ id: 'cash', kind: 'cash' }, { id: 'bank_transfer', kind: 'bank' }];
export const partsLabel = (parts) => (parts?.length > 1 ? parts.map((p) => methodLabel(p.method)).join(' + ') : methodLabel(parts?.[0]?.method || 'cash'));

/**
 * Opens the "record a payment" dialog.
 *  opts: { title, currency, amount, from: [{id,name}], from_id, to: [{id,name}], to_id, onSave({from,to,amount,date,parts,note}) -> Promise }
 */
export function paymentModal(opts) {
  const { currency } = opts; const methods = enabledMethods(); let last; try { last = localStorage.getItem('bs-last-method'); } catch { /* optional preference */ }
  const first = methods.some((m) => m.id === last) ? last : 'cash';
  const opt = (m, sel) => `<option value="${esc(m.id)}" ${sel === m.id ? 'selected' : ''}>${esc(methodLabel(m.id))}</option>`;
  const row = (method, amount, removable) => `<div class="row part" style="margin:4px 0"><select aria-label="${esc(t('Payment method'))}" data-m>${methods.map((m) => opt(m, method)).join('')}</select><input data-a inputmode="decimal" aria-label="${esc(t('Amount ({currency})', { currency }))}" value="${esc(amount)}" style="max-width:8rem">${removable ? `<button type="button" class="icon" data-rm aria-label="${esc(t('Remove'))}">✕</button>` : ''}</div>`;
  modal(opts.title || t('Record payment'), `<form id="sf">
    ${opts.cover ? `<div class="debt-summary"><b>${esc(opts.from[0].name)} → ${esc(opts.to[0].name)}</b><strong>${money(opts.amount, currency)}</strong></div>
      <fieldset class="choices"><legend>${esc(t('How do you want to cover the debt of {name}?', { name: opts.cover }))}</legend>
        <label><input type="radio" name="kind" value="advance" required><span><b>${esc(t('Advance'))}</b><small>${esc(t('{name} still owes the group. Your balance increases.', { name: opts.cover }))}</small></span></label>
        <label><input type="radio" name="kind" value="gift"><span><b>${esc(t('Gift'))}</b><small>${esc(t('Reduce the debt of {name} without reimbursement.', { name: opts.cover }))}</small></span></label>
      </fieldset><p class="muted small">${esc(t('Only record payments already made. BoteSplit does not transfer money.'))}</p>` : ''}
    <div class="row" ${opts.cover ? 'style="display:none"' : ''}><div class="grow"><label>${esc(t('Who pays'))}</label><select name="from">${opts.from.map((p) => `<option value="${p.id}" ${p.id === (opts.from_id ?? opts.from[0].id) ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
      <div class="grow"><label>${esc(t('Who receives'))}</label><select name="to">${opts.to.map((p) => `<option value="${p.id}" ${p.id === (opts.to_id ?? opts.to[0].id) ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div></div>
    <div class="row"><div class="grow"><label>${esc(t('Amount ({currency})', { currency }))}</label><input name="amount" inputmode="decimal" required value="${fromCents(opts.amount)}"></div><div class="grow"><label>${esc(t('Date'))}</label><input type="date" name="date" value="${today()}" required></div></div>
    ${opts.track ? `<div class="debt-preview"><progress max="${opts.amount}" value="0" aria-label="${esc(t('Payment'))}"></progress><b role="status"></b>
      <small>${esc(t('Only record payments already made. BoteSplit does not transfer money.'))}</small></div>` : ''}
    <fieldset class="parts"><legend>${esc(t('How was it paid?'))}</legend><div id="rows">${row(first, fromCents(opts.amount), false)}</div>
      <button type="button" class="sm ghost" id="addpart">➕ ${esc(t('Add another method'))}</button><p id="phint" class="small" aria-live="polite" style="margin:6px 0 0"></p></fieldset>
    <label>${esc(t('Note'))}</label><input name="note" maxlength="200"><p></p><button class="block">${esc(t('Save payment'))}</button></form>`, (b, close) => {
    const f = $('#sf', b); const rows = $('#rows', b);
    const total = () => { try { return parseMoney(f.amount.value || '0'); } catch { return 0; } };
    const cents = (v) => { try { return parseMoney(v || '0'); } catch { return 0; } };
    const sync = () => {
      const ps = $$('.part', rows); const t0 = total();
      if (opts.track) {
        $('progress', f).value = Math.max(0, t0);
        const invalid = t0 > opts.amount || t0 <= 0;
        $('[role=status]', f).textContent = invalid ? t('Invalid amount') : t('Remaining debt {amount}', { amount: money(opts.amount - t0, currency) });
        $('button.block', f).disabled = invalid;
      }
      if (opts.cover) $('.debt-summary strong', b).textContent = money(t0, currency);
      if (ps.length === 1) $('[data-a]', ps[0]).value = fromCents(t0); // a single method always carries the whole amount
      const sum = ps.reduce((a, p) => a + cents($('[data-a]', p).value), 0); const hint = $('#phint', b);
      hint.textContent = ps.length === 1 || sum === t0 ? '' : sum < t0 ? t('Methods add up to {sum}: {missing} still to assign', { sum: money(sum, currency), missing: money(t0 - sum, currency) }) : t('Methods add up to {sum}: {extra} too much', { sum: money(sum, currency), extra: money(sum - t0, currency) });
      hint.className = `small ${sum === t0 || ps.length === 1 ? '' : 'neg'}`;
      $$('[data-rm]', rows).forEach((x) => { x.onclick = () => { x.closest('.part').remove(); sync(); }; });
    };
    $('#addpart', b).onclick = () => { const used = new Set($$('[data-m]', rows).map((s) => s.value)); const next = methods.find((m) => !used.has(m.id))?.id || first; const missing = Math.max(0, total() - $$('.part', rows).reduce((a, p) => a + cents($('[data-a]', p).value), 0));
      rows.insertAdjacentHTML('beforeend', row(next, fromCents(missing), true)); sync(); };
    f.addEventListener('input', sync); f.addEventListener('change', sync); sync();
    f.onsubmit = guard(async (e) => {
      e.preventDefault(); const amount = total(); if (amount <= 0) throw new Error(t('Amount must be greater than 0'));
      const parts = $$('.part', rows).map((p) => ({ method: $('[data-m]', p).value, amount: cents($('[data-a]', p).value) })).filter((p) => p.amount > 0);
      if (!parts.length || parts.reduce((a, p) => a + p.amount, 0) !== amount) throw new Error(t('The payment methods do not add up to the amount'));
      if ((opts.cover || opts.track) && amount > opts.amount) throw new Error(t('Invalid amount'));
      try { localStorage.setItem('bs-last-method', parts[0].method); } catch { /* optional preference */ }
      const save = $('button.block', f);
      if (save.disabled) return;
      save.disabled = true;
      try {
        await opts.onSave({ kind: f.kind?.value, from: Number(f.from.value), to: Number(f.to.value), amount, date: f.date.value, parts, note: f.note.value });
        close();
      } finally { save.disabled = false; }
    });
  });
}
void toast;
