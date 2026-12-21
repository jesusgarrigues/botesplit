import { $, $$, esc, state, api, money, signed, toast, modal, confirmBox, guard, avatar } from '../ui.js';
import { cached, net } from '../store.js';
import { t, tp, fmtDate } from '../i18n.js';
import { paymentModal, partsLabel } from './pay.js';
import { newGroupModal } from './newgroup.js';
import { householdsModal } from './group.js';

let cTab = 'groups';

export async function communityView(id, { shell, loading, setRefresh }) {
  loading();
  const { data, stale } = await cached(`/api/communities/${id}/data`);
  const refresh = () => communityView(id, { shell, loading, setRefresh }); setRefresh(refresh);
  const c = data.community; const isAdmin = ['owner', 'admin'].includes(data.my_role); const pn = Object.fromEntries(data.people.map((p) => [p.id, p.name]));
  const curs = [...new Set(data.groups.map((g) => g.currency))]; const multi = curs.length > 1 || (curs.length === 1 && curs[0] !== c.currency);
  const tabs = [['groups', t('Groups')], ['balances', t('Balances')], ['payments', t('Payments')], ['people', t('People')], ...(multi && isAdmin ? [['rates', t('Exchange rates')]] : [])];
  if (!tabs.find((x) => x[0] === cTab)) cTab = 'groups';
  const nodeName = (nid) => (typeof nid === 'number' ? pn[nid] || '?' : String(nid).startsWith('f') ? data.currencies.flatMap((x) => x.nodes).find((n) => n.id === nid)?.name || t('Common fund') : '?');
  const sugg = (cur, list, converted) => (list.length ? list.map((s, i) => { const fund = typeof s.from !== 'number' || typeof s.to !== 'number';
    return `<div class="item static"><div class="grow"><b>${esc(s.from_label || nodeName(s.from))}</b> → <b>${esc(s.to_label || nodeName(s.to))}</b><div class="amount">${money(s.amount, cur)}</div></div>${fund ? `<span class="muted small">${esc(t('Settle the fund inside its group'))}</span>` : `<button class="sm ghost" data-pay="${converted ? 'c' : ''}${esc(cur)}|${i}">${esc(t('Record payment'))}</button>`}</div>`; }).join('') : `<div class="empty">${esc(t('All settled ✔'))}</div>`);
  const nets = (cur, nodes) => nodes.map((n) => `<div class="row sb" style="padding:4px 0"><span>${esc(n.name)}${n.unit ? ' 👨‍👩‍👧' : ''}</span>${signed(n.net, cur)}</div>`).join('');

  const html = {
    groups: () => `<div class="card list">${data.groups.length ? data.groups.map((g) => `${g.mine ? `<a class="item" href="#/g/${g.id}" style="color:inherit">` : '<div class="item static">'}<span class="cat" aria-hidden="true">👥</span><span class="grow"><b>${esc(g.name)}</b> <span class="chip">${esc(g.currency)}</span>${g.archived ? ` <span class="chip gray">${esc(t('archived'))}</span>` : ''}
        <span class="muted small" style="display:block">${esc(tp('{count} member', '{count} members', g.members))} · ${esc(t('spent {amount}', { amount: money(g.total_spent, g.currency) }))}${g.mine ? '' : ` · ${esc(t('You are not in this group'))}`}</span></span>${g.mine ? '</a>' : '</div>'}`).join('') : `<div class="empty">${esc(t('No groups yet.'))}</div>`}</div>
      <div class="row"><button class="grow" id="ng">➕ ${esc(t('New group in this community'))}</button><button class="ghost" id="eg">${esc(t('Add an existing group'))}</button></div>`,
    balances: () => `${data.missing_rates.length && data.currencies.length > 1 ? `<div class="card warn" role="note">${esc(t('To settle everything in one go, set the exchange rate of {currencies} first.', { currencies: data.missing_rates.join(', ') }))}${isAdmin ? ` <a href="#" id="gorates">${esc(t('Exchange rates'))}</a>` : ''}</div>` : ''}
      ${data.converted ? `<div class="card"><h3>${esc(t('Everything in {currency}', { currency: c.currency }))}</h3><p class="muted small">${esc(t('Converted with the exchange rates of this community.'))}</p>${nets(c.currency, data.converted.nodes)}<h3 style="margin-top:10px">${esc(t('How to settle up'))}</h3>${sugg(c.currency, data.converted.suggestions, true)}</div>` : ''}
      ${data.currencies.length ? data.currencies.map((x) => `<div class="card"><h3>${esc(t('In {currency}', { currency: x.currency }))}</h3>${nets(x.currency, x.nodes)}<h3 style="margin-top:10px">${esc(t('How to settle up'))}</h3>${sugg(x.currency, x.suggestions, false)}</div>`).join('') : `<div class="empty card">${esc(t('No balances yet.'))}</div>`}`,
    payments: () => `<div class="card">${data.settlements.length ? data.settlements.map((s) => `<div class="item static"><div class="grow">${esc(t('{from} paid {to}', { from: s.from_name, to: s.to_name }))}<div class="muted small">${fmtDate(s.date)} · ${esc(partsLabel(s.parts))}${s.note ? ` · ${esc(s.note)}` : ''}</div></div><span class="amount">${money(s.amount, s.currency)}</span><button class="icon" data-del="${s.id}" aria-label="${esc(t('Delete payment'))}">🗑️</button></div>`).join('') : `<p class="muted">${esc(t('No payments yet.'))}</p>`}</div>`,
    people: () => `<div class="card">${data.people.map((p) => `<div class="item static">${avatar(p.name)}<span class="grow"><b>${esc(p.name)}</b>${p.id === data.me ? ` ${esc(t('(you)'))}` : ''}<span class="muted small" style="display:block">${esc(p.role === 'owner' ? t('Owner') : p.role === 'admin' ? t('Administrator') : t('Member'))}${p.user_id ? '' : ` · ${esc(t('no account'))}`}${p.household_id ? ` · 👨‍👩‍👧` : ''}</span></span></div>`).join('')}</div>
      ${isAdmin ? `<div class="row"><button class="ghost grow" id="ap">➕ ${esc(t('Add person without account'))}</button><button class="ghost grow" id="hh">${esc(t('Edit who pays together'))}</button></div><p></p><button class="ghost block" id="ce">${esc(t('Edit community'))}</button>` : ''}`,
    rates: () => `<div class="card"><p class="muted small">${esc(t('How much is one unit worth in {currency}? Used only to show everything in one currency and settle in one go.', { currency: c.currency }))}</p>${curs.filter((x) => x !== c.currency).map((x) => `<div class="row" style="padding:4px 0"><label class="grow" style="margin:0" for="r-${x}">${esc(t('1 {from} =', { from: x }))}</label><input id="r-${x}" data-rate="${x}" inputmode="decimal" value="${data.rates[x] ?? ''}" style="max-width:9rem"><span>${esc(c.currency)}</span></div>`).join('')}<p></p><button class="block" id="sr">${esc(t('Save exchange rates'))}</button></div>`,
  };
  shell(c.name, `${stale ? `<div class="card warn" role="status">📴 ${esc(t('Showing data saved on this device.'))}</div>` : ''}${c.description ? `<p class="muted">${esc(c.description)}</p>` : ''}<p><span class="chip">${esc(t('Base currency'))}: ${esc(c.currency)}</span></p>
    <div class="tabs" role="tablist" aria-label="${esc(t('Community sections'))}">${tabs.map(([k, v]) => `<button role="tab" id="ctab-${k}" aria-selected="${cTab === k}" aria-controls="ctab" tabindex="${cTab === k ? 0 : -1}" class="${cTab === k ? 'on' : ''}" data-tab="${k}">${esc(v)}</button>`).join('')}</div>
    <div id="ctab" role="tabpanel" aria-labelledby="ctab-${cTab}">${html[cTab]()}</div>`, { back: '#/' });
  $$('[data-tab]').forEach((b) => (b.onclick = () => { cTab = b.dataset.tab; refresh(); }));
  $('#gorates')?.addEventListener('click', (e) => { e.preventDefault(); cTab = 'rates'; refresh(); });

  if (cTab === 'groups') {
    $('#ng').onclick = () => newGroupModal({ fixed: c.id, onDone: (gid, mode) => { location.hash = `#/g/${gid}?start=${mode}`; } });
    $('#eg').onclick = guard(async () => {
      const mine = (await api('GET', '/api/groups')).filter((g) => !g.community_id); if (!mine.length) throw new Error(t('You have no standalone groups to add.'));
      modal(t('Add an existing group'), `<form><label>${esc(t('Group'))}</label><select name="g">${mine.map((g) => `<option value="${g.id}">${esc(g.name)} (${esc(g.currency)})</option>`).join('')}</select><p class="muted small">${esc(t('Its members become people of this community.'))}</p><button class="block">${esc(t('Add'))}</button></form>`, (b, close) => {
        $('form', b).onsubmit = guard(async (e) => { e.preventDefault(); await api('PUT', `/api/groups/${new FormData(e.target).get('g')}/community`, { community_id: c.id }); close(); refresh(); }); });
    });
  }
  if (cTab === 'balances') $$('[data-pay]').forEach((btn) => (btn.onclick = () => {
    const [key, i] = btn.dataset.pay.split('|'); const converted = key.startsWith('c'); const cur = converted ? key.slice(1) : key;
    const s = (converted ? data.converted : data.currencies.find((x) => x.currency === cur)).suggestions[Number(i)]; const people = (ids) => ids.map((pid) => ({ id: pid, name: pn[pid] }));
    paymentModal({ currency: cur, amount: s.amount, from: people(s.from_unit), from_id: s.from, to: people(s.to_unit), to_id: s.to,
      onSave: async (r) => { if (!net.online) throw new Error(t('No connection: this action needs internet'));
        const res = await api('POST', '/api/sync', { ops: [{ client_id: crypto.randomUUID(), type: 'csettlement.create', community_id: c.id, payload: { from_person: r.from, to_person: r.to, currency: cur, amount: r.amount, date: r.date, parts: r.parts, note: r.note } }] });
        if (res.results[0].status !== 'ok') throw new Error(res.results[0].error || t('The server rejected the change')); toast(t('Saved')); refresh(); } });
  }));
  if (cTab === 'payments') $$('[data-del]').forEach((b) => (b.onclick = guard(async () => { if (await confirmBox(t('Delete this payment?'))) { await api('POST', '/api/sync', { ops: [{ client_id: crypto.randomUUID(), type: 'csettlement.delete', target_id: Number(b.dataset.del) }] }); refresh(); } })));
  if (cTab === 'rates') $('#sr').onclick = guard(async () => { const rates = {}; $$('[data-rate]').forEach((i) => { const v = parseFloat(String(i.value).replace(',', '.')); if (v > 0) rates[i.dataset.rate] = v; }); await api('PUT', `/api/communities/${c.id}/rates`, { rates }); toast(t('Exchange rates saved')); refresh(); });
  if (cTab === 'people') {
    $('#ap')?.addEventListener('click', () => modal(t('Add person without account'), `<form><label>${esc(t('Name'))}</label><input name="name" required maxlength="60"><p></p><button class="block">${esc(t('Add'))}</button></form>`, (b, close) => {
      $('form', b).onsubmit = guard(async (e) => { e.preventDefault(); await api('POST', `/api/communities/${c.id}/people`, { name: new FormData(e.target).get('name') }); close(); refresh(); }); }));
    $('#hh')?.addEventListener('click', () => householdsModal(data.people.map((p) => ({ id: p.id, name: p.name, unit: p.household_id ? `h${p.household_id}` : null })), async (lists) => { await api('PUT', `/api/communities/${c.id}/households`, { households: lists }); refresh(); }));
    $('#ce')?.addEventListener('click', () => modal(t('Edit community'), `<form><label>${esc(t('Name'))}</label><input name="name" value="${esc(c.name)}" required><label>${esc(t('Description (optional)'))}</label><input name="description" value="${esc(c.description)}"><label>${esc(t('Base currency'))}</label><input name="currency" value="${esc(c.currency)}" maxlength="3" style="text-transform:uppercase"><p></p><button class="block">${esc(t('Save'))}</button>
      ${data.my_role === 'owner' ? `<p></p><button type="button" class="danger block" id="cdel">${esc(t('Delete community'))}</button><p class="muted small">${esc(t('The groups are kept as standalone groups.'))}</p>` : ''}</form>`, (b, close) => {
      $('form', b).onsubmit = guard(async (e) => { e.preventDefault(); const f = new FormData(e.target); await api('PATCH', `/api/communities/${c.id}`, { name: f.get('name'), description: f.get('description'), currency: String(f.get('currency')).toUpperCase() }); close(); refresh(); });
      $('#cdel', b)?.addEventListener('click', guard(async () => { if (await confirmBox(t('Delete this community? The groups are kept.'))) { await api('DELETE', `/api/communities/${c.id}`); close(); location.hash = '#/'; } })); }));
  }
  void state;
}
