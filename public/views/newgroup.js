import { budgetField, readBudgets } from './budget.js';
// Creating groups and communities. The default currency is the one of the country the user is in right now (time zone based).
import { $, esc, state, api, modal, guard } from '../ui.js';
import { t, countryName } from '../i18n.js';
import { currencyForTimezone, countryOfTimezone } from '/shared/geo.js';

/** { currency, country } suggested for where the device is right now; falls back to the profile currency. */
export function suggestedCurrency() {
  let tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { /* no Intl time zone */ }
  const country = countryOfTimezone(tz); const cur = currencyForTimezone(tz);
  return { currency: cur || state.user.currency, country: cur ? country : null };
}
const hint = (s) => (s.country ? t('Currency suggested from where you are now ({country}). You can change it.', { country: countryName(s.country) }) : '');

/** communities: [{id,name}] the user belongs to (for the selector); fixed: a community id when opened from a community. */
export function newGroupModal({ communities = [], fixed = null, onDone }) {
  const s = suggestedCurrency();
  modal(t('Group or fund'), `<form>
    <fieldset class="choices"><legend class="sr-only">${esc(t('Group or fund'))}</legend>
      <label><input type="radio" name="mode" value="group"><span><b>${esc(t('Split expenses'))}</b><small>${esc(t('Each person pays as they go. Settle the difference later.'))}</small></span></label>
      <label><input type="radio" name="mode" value="fund" checked><span><b>${esc(t('Common fund'))}</b><small>${esc(t('Contribute money first. Pay from the fund or out of pocket.'))}</small></span></label>
    </fieldset><label>${esc(t('Name'))}</label><input name="name" required maxlength="80" placeholder="${esc(t('Lisbon trip, Flat, Christmas dinner…'))}">
    <label>${esc(t('Description (optional)'))}</label><input name="description" maxlength="300">
    <label>${esc(t('Currency'))}</label><input name="currency" value="${esc(s.currency)}" maxlength="3" style="text-transform:uppercase" aria-describedby="chint"><p id="chint" class="muted small">${esc(hint(s))}</p>
    ${budgetField()}
    ${!fixed && communities.length ? `<label>${esc(t('Community (optional)'))}</label><select name="community"><option value="">${esc(t('None'))}</option>${communities.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>` : ''}
    <p></p><button class="block">${esc(t('Create fund'))}</button></form>`, (b, close) => {
    $('form', b).onchange = (e) => { if (e.target.name !== 'mode') return; $('button.block', b).textContent = e.currentTarget.mode.value === 'fund' ? t('Create fund') : t('Create group'); };
    $('form', b).onsubmit = guard(async (e) => { e.preventDefault(); const f = new FormData(e.target); const community_id = fixed || Number(f.get('community')) || undefined;
      const r = await api('POST', '/api/groups', { budgets: readBudgets(e.target), name: f.get('name'), description: f.get('description'), currency: String(f.get('currency')).toUpperCase(), pool_enabled: f.get('mode') === 'fund', community_id }); close(); onDone(r.id, f.get('mode')); });
  });
}

export function newCommunityModal({ onDone }) {
  const s = suggestedCurrency();
  modal(t('New community'), `<form><p class="muted small">${esc(t('A community gathers the groups of the same people (friends, family, trips). Each group has its own currency; the community has a base currency.'))}</p>
    <label>${esc(t('Name'))}</label><input name="name" required maxlength="80" placeholder="${esc(t('Friends, Family…'))}"><label>${esc(t('Description (optional)'))}</label><input name="description" maxlength="300">
    <label>${esc(t('Base currency'))}</label><input name="currency" value="${esc(state.user.currency)}" maxlength="3" style="text-transform:uppercase"><p class="muted small">${esc(hint(s) && t('Groups you create get the currency of where you are; the community keeps your usual one.'))}</p>
    <p></p><button class="block">${esc(t('Create community'))}</button></form>`, (b, close) => {
    $('form', b).onsubmit = guard(async (e) => { e.preventDefault(); const f = new FormData(e.target); const r = await api('POST', '/api/communities', { name: f.get('name'), description: f.get('description'), currency: String(f.get('currency')).toUpperCase() }); close(); onDone(r.id); });
  });
}
