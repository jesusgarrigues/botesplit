import { bindCollection, paymentStatus } from './collection.js';
import { plansPanel, bindPlans } from './plans.js';
import { meter, budgetPanel, editBudget } from './budget.js';
import { insights, bindInsights } from './insights.js';
import { matchExpense } from '/shared/insights.js';
import { personalReading } from '../receipt-assistant.js';
import { computeShares, FinanceError } from '/shared/finance.js';
import { icon, $, $$, esc, state, api, money, signed, parseMoney, fromCents, today, avatar, toast, modal, confirmBox, guard, CAT_ICON, CAT_NAME } from '../ui.js';
import { cached, mutate, pendingOps, overlay, discardOp, retryOp, net } from '../store.js';
import { t, fmtDate } from '../i18n.js';
import { prepareImage, readLocally, readWithAi, uploadReceipt } from '../receipts.js';
import { paymentModal, partsLabel, methodLabel } from './pay.js';
export { methodLabel };

let gTab = 'expenses';
const pendingChip = () => `<span class="chip gray" title="${esc(t('It will sync when you are back online'))}">⏳ ${esc(t('pending'))}</span>`;
const poolName = () => t('Common fund');

export async function groupView(id, { shell, loading, setRefresh }) {
  loading();
  const { data, stale } = await cached(`/api/groups/${id}/data`);
  if (!stale) cached('/api/groups').catch(() => {}); // keeps the saved group list fresh for offline use
  const [ops, drafts] = await Promise.all([pendingOps(), net.online ? api('GET', `/api/drafts?group_id=${data.group.id}`).catch(() => []) : []]);
  if (location.hash.split('?')[0] !== `#/g/${id}`) return;
  const params = new URLSearchParams(location.hash.split('?')[1]);
  const start = params.get('start');
  if (start) {
    gTab = ['fund', 'deposit'].includes(start) ? 'fund' : start === 'payment' ? 'balances' : 'expenses';
    history.replaceState(null, '', `#/g/${id}`);
  }
  const v = overlay(data, ops.filter((o) => o.group_id === data.group.id || o.group_id === undefined));
  const g = v.group; const cur = g.currency; const mem = Object.fromEntries(v.members.map((m) => [m.id, m]));
  const me = mem[data.me]; const isAdmin = ['owner', 'admin'].includes(data.my_role);
  const needReview = ops.filter((o) => o.status !== 'pending' && (o.group_id === g.id || v.expenses.some((e) => e.id === o.target_id))).length;
  const refresh = async () => {
    if (location.hash.split('?')[0] === `#/g/${id}`) await groupView(id, { shell, loading, setRefresh });
  };
  setRefresh(() => { if (stale || ops.length) return refresh(); });
  const tabs = [['expenses', t('Expenses')], ['balances', t('Balances')], ...(g.pool_enabled ? [['fund', t('Fund')]] : []), ['summary', t('Summary')], ['members', t('Members')]];
  if (!tabs.find((x) => x[0] === gTab)) gTab = 'expenses';
  const catNames = CAT_NAME();
  const nameOf = (mid) => (mid === 'pool' ? poolName() : mem[mid]?.name || '?');
  const unitsList = Object.values(v.members.reduce((acc, m) => { if (m.unit) (acc[m.unit] ||= []).push(m); return acc; }, {}));
  const involvesMe = (s) => (s.from_unit || [s.from]).includes(data.me) || (s.to_unit || [s.to]).includes(data.me);
  const plan = [...(v.unit_suggestions || v.suggestions)].sort((a, b) => Number(involvesMe(b)) - Number(involvesMe(a))); // payer units when there are households

  const mine = (e) => e.shares.find((s) => s.member_id === data.me);
  const expItem = (e) => `<button class="item" data-exp="${esc(e.id)}" aria-label="${esc(t('{description}, {amount}. Edit', { description: e.description, amount: money(e.amount, cur) }))}"><span class="cat" aria-hidden="true">${CAT_ICON[e.category] || '🧾'}</span>
    <span class="grow"><b>${esc(e.description)}</b> ${e._pending ? pendingChip() : ''}${e.receipt_id || e.receipt_local ? ` <span aria-label="${esc(t('Has a receipt'))}">📎</span>` : ''}<span class="muted small" style="display:block">${fmtDate(e.date)} · ${e.from_pool ? `💰 ${esc(poolName())}` : esc(t('paid by {name}', { name: mem[e.paid_by]?.name || '?' }))}</span></span>
    <span class="right"><span class="amount">${money(e.amount, cur)}</span>${mine(e) ? `<span class="muted small" style="display:block">${esc(t('you: {amount}', { amount: money(mine(e).share, cur) }))}</span>` : ''}</span></button>`;
  const setl = (s) => {
    const names = { from: nameOf(s.actual_payer || s.from_member), to: nameOf(s.to_member), debtor: nameOf(s.covered_member || s.from_member) };
    const title = s.kind === 'forgive' ? t('{to} forgave a debt of {debtor}', names)
      : s.covered_member ? t('{from} paid {to} for {debtor}', names) : t('{from} paid {to}', names);
    const detail = s.kind === 'forgive' ? t('No money moved') : partsLabel(s.parts);
    const canDelete = !g.archived && (!s.kind || s.kind === 'payment' || s.created_by === state.user.id || s._pending);
    return `<div class="payment-entry"><div class="item static"><div class="grow">${esc(title)} ${s._pending ? pendingChip() : ''}
      <div class="muted small">${fmtDate(s.date)} · ${esc(detail)} ${s.covered_member ? esc(s.kind === 'gift' ? t('Gift') : t('Advance')) : ''}${s.note ? ` · ${esc(s.note)}` : ''}</div></div>
      <span class="amount">${money(s.amount, cur)}</span>${canDelete ? `<button class="icon" data-del-s="${esc(s.id)}" aria-label="${esc(t('Delete payment'))}">🗑️</button>` : ''}</div>${paymentStatus(s, v, !stale)}</div>`;
  };
  const personalDebts = v.suggestions.filter((s) => s.from !== 'pool' && s.to !== 'pool' && s.from !== data.me);
  const debtButton = (s) => {
    const i = personalDebts.indexOf(s);
    if (i < 0 || g.archived) return '';
    return `<button class="ghost sm" data-debt="${i}">${esc(s.to === data.me ? t('Forgive debt') : t('Pay for someone'))}</button>`;
  };
  const alternatives = () => !v.unit_suggestions || g.archived || !personalDebts.length ? '' : `<div class="card"><h3>${esc(t('Individual debts'))}</h3>
    ${personalDebts.map((s) => `<div class="channel"><div class="grow">${esc(nameOf(s.from))} → ${esc(nameOf(s.to))}<div class="amount">${money(s.amount, cur)}</div></div>
      ${debtButton(s)}</div>`).join('')}</div>`;

  const tabHtml = {
    expenses: () => `${drafts.length ? `<div class="card" role="region" aria-label="${esc(t('Drafts to review'))}"><h3>🤖 ${esc(t('Drafts to review'))}</h3><p class="muted small">${esc(t('Your assistant proposed these. Nothing is charged until you confirm.'))}</p>${drafts.map((d) => `<button class="item" data-draft="${d.id}"><span class="cat" aria-hidden="true">${CAT_ICON[d.category] || '🧾'}</span><span class="grow"><b>${esc(d.description)}</b><span class="muted small" style="display:block">${d.date ? fmtDate(d.date) : ''}</span></span><span class="amount">${money(d.amount, cur)}</span></button>`).join('')}</div>` : ''}
      <div class="row" style="margin-bottom:8px"><input id="q" type="search" aria-label="${esc(t('Search expenses'))}" placeholder="${esc(t('Search expenses…'))}" style="flex:2"><select id="cf" aria-label="${esc(t('Filter by category'))}" style="flex:1"><option value="">${esc(t('All'))}</option>${Object.entries(catNames).map(([k, vv]) => `<option value="${k}">${esc(vv)}</option>`).join('')}</select></div>
      <div class="card list" id="list">${v.expenses.length ? v.expenses.map(expItem).join('') : `<div class="empty">${esc(t('No expenses yet.'))}<br>${esc(t('Tap “Expense” to add the first one.'))}</div>`}</div>`,
    balances: () => `<div class="card"><h3>${esc(t('How to settle up'))}</h3>${v.unit_suggestions ? `<p class="muted small">${esc(t('People who pay together are shown as one payer.'))}</p>` : ''}${plan.length ? plan.map((s, i) => `<div class="settle-row ${involvesMe(s) ? 'my-transfer' : ''}"><div class="row sb"><b>${esc(s.from_label || nameOf(s.from))} → ${esc(s.to_label || nameOf(s.to))}</b><strong class="amount">${money(s.amount, cur)}</strong></div>
        ${g.archived ? '' : `<div class="row"><button class="sm" data-settle="${i}">${esc(t('Record payment'))}</button>${(s.to_unit || [s.to]).includes(data.me) && s.from !== 'pool' && !stale ? `<button class="ghost sm" data-request="${i}">${esc(t('Request payment'))}</button>` : ''}${debtButton(s)}</div>`}</div>`).join('') : `<div class="empty">${esc(t('All settled ✔'))}</div>`}</div>
      ${alternatives()}
      <div class="card"><h3>${esc(t('Balances'))}${ops.some((o) => o.status === 'pending') ? ` <span class="chip gray">${esc(t('estimated, with pending changes'))}</span>` : ''}</h3>${v.members.map((m) => `<div class="item static">${avatar(m.name, m.color)}<div class="grow"><b>${esc(m.name)}</b>${m.user_id ? '' : ` <span class="chip gray">${esc(t('no account'))}</span>`}
        <div class="muted small">${esc(t('paid {paid} · consumed {owed}', { paid: money(m.paid, cur), owed: money(m.owed, cur) }))}${g.pool_enabled ? ` · ${esc(t('fund {amount}', { amount: money(m.deposits - m.withdrawals, cur) }))}` : ''}</div></div>${signed(m.net, cur)}</div>`).join('')}</div>
      <div class="card"><h3>${esc(t('Recorded payments'))}</h3>${v.settlements.length ? v.settlements.map(setl).join('') : `<p class="muted">${esc(t('No payments yet.'))}</p>`}</div>`,
    fund: () => `${!v.pool_moves.length ? `<div class="card intro"><h3>${esc(t('Common fund'))}</h3>${esc(t('Contribute money first. Pay from the fund or out of pocket.'))}</div>` : ''}
      ${g.archived ? '' : `<div class="fund-actions">
        <div class="row"><button class="grow" id="dep">${icon('plus')} ${esc(t('Deposit'))}</button><button class="ghost grow" id="wd">${esc(t('Withdraw'))}</button></div>
        <button class="ghost block" id="add">${icon('plus')} ${esc(t('Expense'))} · ${esc(poolName())}</button>
      </div>`}
      ${plansPanel(v, isAdmin && !g.archived && !stale, true)}
      <div class="card"><h3>${esc(t('Contributed by each member'))}</h3>${v.members.map((m) => `<div class="row sb" style="padding:6px 0"><span>${esc(m.name)}</span><span class="amount">${money(m.deposits - m.withdrawals, cur)}</span></div>`).join('')}</div>
      <div class="card"><h3>${esc(t('Movements'))}</h3>${v.pool_moves.length ? v.pool_moves.map((p) => `<div class="item static"><div class="grow"><b>${esc(nameOf(p.member_id))}</b> ${esc(p.kind === 'deposit' ? t('deposited') : t('withdrew'))} ${p._pending ? pendingChip() : ''}<div class="muted small">${fmtDate(p.date)}${p.note ? ` · ${esc(p.note)}` : ''}</div></div>
        <span class="amount ${p.kind === 'deposit' ? 'pos' : 'neg'}">${p.kind === 'deposit' ? '+' : '−'}${money(p.amount, cur)}</span><button class="icon" data-del-p="${esc(p.id)}" aria-label="${esc(t('Delete movement'))}">🗑️</button></div>`).join('') : `<p class="muted">${esc(t('No movements.'))}</p>`}</div>`,
    summary: () => { const bars = (rows, label) => { const max = Math.max(1, ...rows.map((r) => r.total)); return rows.length ? rows.map((r) => `<div style="margin:8px 0"><div class="row sb"><span>${label(r)}</span><span class="amount">${money(r.total, cur)}</span></div><div class="bar" aria-hidden="true"><i style="width:${(r.total / max) * 100}%"></i></div></div>`).join('') : `<span class="muted">${esc(t('No data'))}</span>`; };
      return `${insights(v)}${budgetPanel(v, isAdmin && !g.archived)}${plansPanel(v, isAdmin && !g.archived && !stale, false)}<div class="card"><h3>${esc(t('By category'))}</h3>${bars(v.summary.byCategory, (r) => `${CAT_ICON[r.category] || ''} ${esc(catNames[r.category] || r.category)}`)}</div><div class="card"><h3>${esc(t('By month'))}</h3>${bars(v.summary.byMonth, (r) => esc(r.month))}</div>
        <div class="card"><h3>${esc(t('Who paid'))}</h3>${bars(v.summary.byPayer, (r) => esc(r.pool ? poolName() : r.name))}</div><div class="card"><h3>${esc(t('Who consumed'))}</h3>${bars(v.summary.byConsumer, (r) => esc(r.name))}</div>`; },
    members: () => `<div class="card">${v.members.map((m) => { const can = isAdmin || m.id === data.me; const tag = can ? 'button' : 'div'; return `<${tag} class="item ${can ? '' : 'static'}" ${can ? `data-mem="${m.id}"` : ''}>${avatar(m.name, m.color)}<span class="grow"><b>${esc(m.name)}</b>${m.id === data.me ? ` ${esc(t('(you)'))}` : ''}
        <span class="muted small" style="display:block">${esc(m.role === 'owner' ? t('Owner') : m.role === 'admin' ? t('Administrator') : t('Member'))}${m.user_id ? '' : ` · ${esc(t('no account'))}`}</span></span>${can ? '<span class="muted" aria-hidden="true">⋯</span>' : ''}</${tag}>`; }).join('')}</div>
      <div class="card"><h3>${esc(t('Invite'))}</h3><p class="muted small">${esc(t('Anyone with this link can join (they need an account). If you rotate it, the previous link stops working.'))}</p><pre id="link" tabindex="0">${esc(location.origin)}/#/join/${esc(g.invite_code)}</pre>
        <div class="row"><button class="grow" id="share">${esc(t('Share link'))}</button><button class="ghost" id="copy">${esc(t('Copy'))}</button></div>
        ${isAdmin ? `<p></p><div class="row"><button class="ghost grow" id="ghost">${icon('plus')} ${esc(t('Add participant without account'))}</button><button class="ghost" id="rot" aria-label="${esc(t('Generate a new link'))}">🔄</button></div>` : ''}</div>
      ${isAdmin || v.members.some((m) => m.unit) ? `<div class="card"><h3>${esc(t('Who pays together'))}</h3><p class="muted small">${esc(t('People who settle together (a couple, a family) are treated as one payer: only one of them pays for all.'))}</p>
        ${unitsList.length ? unitsList.map((u) => `<div class="row" style="padding:4px 0">👨‍👩‍👧 <b>${esc(u.map((m) => m.name).join(' + '))}</b></div>`).join('') : `<p class="muted">${esc(t('Everyone pays on their own.'))}</p>`}
        ${isAdmin ? (data.community ? `<p class="muted small">${esc(t('This group uses the payers set in its community.'))} <a href="#/c/${data.community.id}">${esc(data.community.name)}</a></p>` : `<button class="ghost block" id="hh">${esc(t('Edit who pays together'))}</button>`) : ''}</div>` : ''}
      ${isAdmin ? `<div class="card"><h3>${esc(t('Group settings'))}</h3><button class="ghost block" id="gset">${esc(t('Edit group'))}</button></div>` : ''}`,
  };

  let query = '', category = '';
  function selectTab(key) {
    if (stale && net.online) {
      gTab = key;
      return refresh().then(() => $(`#tab-${key}`)?.focus({ preventScroll: true }));
    }
    if (key === gTab) return;
    if (gTab === 'expenses') { query = $('#q').value; category = $('#cf').value; }
    gTab = key;
    render();
    $(`#tab-${key}`).focus({ preventScroll: true });
  }
  render();
  if (!g.archived) {
    if (start === 'payment' && params.has('from')) {
      const i = plan.findIndex(s => s.from === Number(params.get('from')) && s.to === Number(params.get('to')) && involvesMe(s));
      if (i < 0 || stale) toast(t('The outstanding balance has changed. Check the amount.'), true);
      else {
        const button = $(`[data-settle="${i}"]`);
        button.closest('.settle-row').classList.add('requested');
        button.focus();
        button.scrollIntoView({ block: 'center' });
      }
    }
    if (start === 'deposit') $('#dep')?.click();
    if (start === 'expense' || start === 'receipt') {
      $('#add')?.click();
      if (start === 'receipt') {
        const receipt = $('#rcpt');
        if (receipt) { $('#ef').prepend(receipt); $('#radd')?.focus(); }
      }
    }
  }
  function render() {
    shell(g.name, `${stale ? `<div class="card warn" role="status">📴 ${esc(t('Showing data saved on this device. There may be changes from other people you cannot see yet.'))}</div>` : ''}
      ${needReview ? `<button class="block ghost" id="review" style="margin-bottom:12px;border-color:var(--warn);color:var(--warn)">⚠️ ${esc(t('Some changes need your review'))}</button>` : ''}
      ${data.community ? `<p><a class="chip" href="#/c/${data.community.id}">👥 ${esc(data.community.name)}</a></p>` : ''}
      <section class="wallet">
        ${gTab === 'fund' ? `
        <div class="row sb"><span>${esc(t('Fund balance'))}</span><strong>${esc(cur)}</strong></div>
        <div class="balance"><span class="amount">${money(v.pool.balance, cur)}</span></div>
        <div class="row sb wallet-foot"><span>${esc(t('Spent from the fund'))}</span><b>${money(v.pool.spent, cur)}</b></div>` : `
        <div class="row sb"><span>${esc(t('Your balance'))}</span><strong>${esc(cur)}</strong></div>
        <div class="balance">${signed(me.net, cur)}</div>
        <div class="row sb wallet-foot"><span>${esc(t(me.net > 0 ? 'you are owed' : me.net < 0 ? 'you owe' : 'settled'))}</span>
          <span>${esc(t('Total spent'))} · <b>${money(v.totalSpent, cur)}</b></span></div>
        ${gTab !== 'balances' && !g.archived && plan.some(involvesMe) ? `<button id="quick-pay" class="block">${esc(t('Record payment'))}</button>` : ''}`}
      </section>
      ${gTab !== 'summary' && g.budgets?.total ? `<button class="card budget-link" id="budget-link">${meter(g.budgets.total, v.totalSpent, cur)}</button>` : ''}
      <div class="tabs" role="tablist" aria-label="${esc(t('Group sections'))}">${tabs.map(([k, vv]) => `<button role="tab" id="tab-${k}" aria-selected="${gTab === k}" aria-controls="tab" tabindex="${gTab === k ? 0 : -1}" class="${gTab === k ? 'on' : ''}" data-tab="${k}">${esc(vv)}</button>`).join('')}</div>
      <div id="tab" role="tabpanel" aria-labelledby="tab-${gTab}">${tabHtml[gTab]()}</div>
      ${g.archived || gTab !== 'expenses' ? '' : `<button class="fab" id="add">${icon('plus')} ${esc(t('Expense'))}</button>`}`, { back: '#/' });

    $('#budget-link')?.addEventListener('click', () => selectTab('summary'));
    $('#edit-budget')?.addEventListener('click', () => editBudget(g, refresh));
    if (gTab === 'summary') bindInsights(v);
    if (gTab === 'summary' || gTab === 'fund') bindPlans(v, refresh);
    const active = $('.tabs .on');
    if (active) active.parentElement.scrollLeft += active.getBoundingClientRect().left - active.parentElement.getBoundingClientRect().left - (active.parentElement.clientWidth - active.offsetWidth) / 2;
    $$('[data-tab]').forEach((b) => { b.onclick = () => { selectTab(b.dataset.tab); };
      b.onkeydown = (e) => { const i = tabs.findIndex((x) => x[0] === gTab); const dir = document.dir === 'rtl' ? -1 : 1; const n = e.key === 'ArrowRight' ? i + dir : e.key === 'ArrowLeft' ? i - dir : null; if (n === null) return; selectTab(tabs[(n + tabs.length) % tabs.length][0]); }; });
    $('#add')?.addEventListener('click', () => expenseModal(v, data.me, null, refresh, null, gTab === 'fund'));
    $('#review')?.addEventListener('click', () => reviewModal(refresh));
    const saved = (r) => { toast(r.state === 'queued' ? t('Saved on this device · it will sync when you are back online') : r.state === 'conflict' ? t('There is a conflict to review') : t('Saved')); refresh(); };

    if (gTab === 'expenses') {
      const bind = () => $$('[data-exp]').forEach((el) => (el.onclick = () => expenseModal(v, data.me, v.expenses.find((e) => String(e.id) === el.dataset.exp), refresh)));
      const apply = () => { const q = $('#q').value.toLowerCase(); const c = $('#cf').value; const rows = v.expenses.filter((e) => (!q || e.description.toLowerCase().includes(q)) && (!c || e.category === c));
        $('#list').innerHTML = rows.map(expItem).join('') || `<div class="empty">${esc(t('No results'))}</div>`; bind(); };
      $('#q').oninput = apply; $('#cf').onchange = apply;
      if (query || category) { $('#q').value = query; $('#cf').value = category; apply(); } else bind();
      $$('[data-draft]').forEach((el) => (el.onclick = () => { const d = drafts.find((x) => String(x.id) === el.dataset.draft); expenseModal(v, data.me, null, refresh, d); }));
    }
    const numId = (x) => (/^\d+$/.test(x) ? Number(x) : x);
    if (gTab === 'balances') {
      $$('[data-debt]').forEach((btn) => { btn.onclick = () => {
        const debt = personalDebts[btn.dataset.debt];
        const forgive = debt.to === data.me;
        const debtor = nameOf(debt.from);
        const title = forgive ? t('Forgive debt') : t('Pay for someone');
        const submit = async (kind, amount, extra = {}) => {
          if (amount < 1 || amount > debt.amount) throw new Error(t('Invalid amount'));
          const payload = { kind, amount, date: today(), from_member: kind === 'advance' ? data.me : debt.from, to_member: debt.to,
            ...(forgive ? {} : { covered_member: debt.from, actual_payer: data.me }), ...extra };
          saved(await mutate({ group_id: g.id, type: 'settlement.create', payload }));
        };
        if (!forgive) {
          paymentModal({ title, currency: cur, amount: debt.amount, cover: debtor,
            from: [me], to: [mem[debt.to]],
            onSave: (r) => submit(r.kind, r.amount, { date: r.date, parts: r.parts, note: r.note }) });
          return;
        }
        modal(title, `<form id="forgive"><div class="debt-summary"><b>${esc(debtor)}</b><strong>${money(debt.amount, cur)}</strong></div>
          <p>${esc(t('Forgive all or part of this debt. No money changes hands.'))}</p>
          <label>${esc(t('Amount ({currency})', { currency: cur }))}</label><input name="amount" required inputmode="decimal" value="${fromCents(debt.amount)}">
          <p class="muted" role="status"></p><button class="block">${esc(title)}</button></form>`, (b, close) => {
          const form = $('form', b);
          const preview = () => {
            let amount = 0;
            try { amount = parseMoney(form.amount.value); } catch { /* typing */ }
            const valid = amount > 0 && amount <= debt.amount;
            $('button', b).disabled = !valid;
            $('[role=status]', b).textContent = valid ? t('Remaining debt {amount}', { amount: money(debt.amount - amount, cur) }) : t('Invalid amount');
          };
          form.oninput = preview; preview();
          form.onsubmit = guard(async (e) => {
            e.preventDefault();
            const amount = parseMoney(form.amount.value);
            if (!await confirmBox(t('Forgive {amount} owed by {name}?', { amount: money(amount, cur), name: debtor }))) return;
            $('button', b).disabled = true;
            try { await submit('forgive', amount); close(); } finally { preview(); }
          });
        });
      }; });
      $$('[data-del-s]').forEach((b) => (b.onclick = guard(async () => { if (await confirmBox(t('Delete this payment?'))) saved(await mutate({ type: 'settlement.delete', target_id: numId(b.dataset.delS) })); })));
    }
    const record = (s) => {
        if (s.from === 'pool' || s.to === 'pool') { // movements to/from the fund are deposits or withdrawals, not payments between people
          return guard(async () => { if (!(await confirmBox(t('Record that {from} pays {amount} to {to}?', { from: nameOf(s.from), amount: money(s.amount, cur), to: nameOf(s.to) })))) return;
            saved(await mutate({ group_id: g.id, type: 'pool.create', payload: s.from === 'pool' ? { member_id: s.to, kind: 'withdraw', amount: s.amount, date: today(), note: t('Fund payout') } : { member_id: s.from, kind: 'deposit', amount: s.amount, date: today(), note: t('Deposit') } })); })();
        }
        const people = (ids) => (ids ? ids.map((id) => ({ id, name: nameOf(id) })) : []);
        paymentModal({ track: true, currency: cur, amount: s.amount, from: people(s.from_unit || [s.from]), from_id: s.from, to: people(s.to_unit || [s.to]), to_id: s.to,
          onSave: async (r) => saved(await mutate({ group_id: g.id, type: 'settlement.create', payload: { expected_debt: s.amount, from_member: r.from, to_member: r.to, amount: r.amount, date: r.date, parts: r.parts, note: r.note } })) });
    };
    bindCollection(v, plan, nameOf, refresh);
    $$('[data-settle]').forEach((b) => (b.onclick = () => record(plan[b.dataset.settle])));
    $('#quick-pay')?.addEventListener('click', () => {
      const personal = plan.filter(involvesMe);
      if (personal.length === 1) record(personal[0]);
      else selectTab('balances');
    });
    if (gTab === 'fund') {
      const poolForm = (kind) => modal(kind === 'deposit' ? t('Deposit to the fund') : t('Withdraw from the fund'), `<form><label>${esc(t('Member'))}</label><select name="member_id">${v.members.map((m) => `<option value="${m.id}" ${m.id === data.me ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
        <label>${esc(t('Amount ({currency})', { currency: cur }))}</label><input name="amount" inputmode="decimal" required><label>${esc(t('Date'))}</label><input type="date" name="date" value="${today()}" required><label>${esc(t('Note'))}</label><input name="note" maxlength="200"><p></p><button class="block">${esc(t('Save'))}</button></form>`, (b, close) => {
        $('form', b).onsubmit = guard(async (e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
          const r = await mutate({ type: 'pool.create', group_id: g.id, payload: { kind, member_id: Number(f.member_id), amount: parseMoney(f.amount), date: f.date, note: f.note } }); close(); saved(r); });
      });
      $('#dep')?.addEventListener('click', () => poolForm('deposit'));
      $('#wd')?.addEventListener('click', () => poolForm('withdraw'));
      $$('[data-del-p]').forEach((b) => (b.onclick = guard(async () => { if (await confirmBox(t('Delete this movement?'))) saved(await mutate({ type: 'pool.delete', target_id: numId(b.dataset.delP) })); })));
    }
    if (gTab === 'members') {
      const link = `${location.origin}/#/join/${g.invite_code}`;
      $('#copy').onclick = guard(async () => { await navigator.clipboard.writeText(link); toast(t('Link copied')); });
      $('#share').onclick = guard(async () => { if (navigator.share) await navigator.share({ title: g.name, text: t('Join “{group}” on BoteSplit', { group: g.name }), url: link }); else { await navigator.clipboard.writeText(link); toast(t('Link copied')); } });
      $('#ghost')?.addEventListener('click', () => { const inGroup = new Set(v.members.map((m) => m.person_id)); const pool = (data.community_people || []).filter((p) => !inGroup.has(p.id));
        modal(t('Participant without account'), `<form>${pool.length ? `<label>${esc(t('Someone from the community'))}</label><select name="person"><option value="">${esc(t('A new person'))}</option>${pool.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>` : ''}
          <label>${esc(t('Name'))}</label><input name="name" maxlength="60"><p class="muted small">${esc(t('They can link to their account later by joining with the invitation link.'))}</p><button class="block">${esc(t('Add'))}</button></form>`, (b, close) => {
          $('form', b).onsubmit = guard(async (e) => { e.preventDefault(); const f = new FormData(e.target); const person = Number(f.get('person')) || undefined; const nm = f.get('name') || pool.find((p) => p.id === person)?.name; if (!nm) throw new Error(t('Add a description'));
            await api('POST', `/api/groups/${id}/members`, { name: nm, person_id: person }); close(); refresh(); }); }); });
      $('#rot')?.addEventListener('click', guard(async () => { if (await confirmBox(t('The current link will stop working. Generate a new one?'))) { await api('POST', `/api/groups/${id}/rotate-invite`); refresh(); } }));
      $$('[data-mem]').forEach((el) => (el.onclick = () => memberModal(v, data, mem[el.dataset.mem], refresh)));
      $('#hh')?.addEventListener('click', () => householdsModal(v.members.map((m) => ({ id: m.id, name: m.name, unit: m.unit })), async (lists) => { await api('PUT', `/api/groups/${id}/households`, { households: lists }); refresh(); }));
      $('#gset')?.addEventListener('click', () => modal(t('Edit group'), `<form><label>${esc(t('Name'))}</label><input name="name" value="${esc(g.name)}" required><label>${esc(t('Description'))}</label><input name="description" value="${esc(g.description)}">
        <label class="inline"><input type="checkbox" name="pool" ${g.pool_enabled ? 'checked' : ''}> ${esc(t('Use a common fund'))}</label><label class="inline"><input type="checkbox" name="archived" ${g.archived ? 'checked' : ''}> ${esc(t('Archived (read-only)'))}</label><p></p><button class="block">${esc(t('Save'))}</button>
        ${data.my_role === 'owner' ? `<p></p><button type="button" class="danger block" id="gdel">${esc(t('Delete group'))}</button>` : ''}</form>`, (b, close) => {
        $('form', b).onsubmit = guard(async (e) => { e.preventDefault(); const f = new FormData(e.target); await api('PATCH', `/api/groups/${id}`, { name: f.get('name'), description: f.get('description'), pool_enabled: f.has('pool'), archived: f.has('archived') }); close(); refresh(); });
        $('#gdel', b)?.addEventListener('click', guard(async () => { if (await confirmBox(t('All expenses and movements will be deleted. Delete the group permanently?'))) { await api('DELETE', `/api/groups/${id}`); close(); location.hash = '#/'; } }));
      }));
    }
  }
}

function memberModal(v, data, m, reload) {
  const isOwner = data.my_role === 'owner'; const isAdmin = ['owner', 'admin'].includes(data.my_role);
  modal(m.name, `<form><label>${esc(t('Name in the group'))}</label><input name="name" value="${esc(m.name)}" maxlength="60">
    ${isOwner && m.role !== 'owner' && m.user_id ? `<label>${esc(t('Role'))}</label><select name="role"><option value="member" ${m.role === 'member' ? 'selected' : ''}>${esc(t('Member'))}</option><option value="admin" ${m.role === 'admin' ? 'selected' : ''}>${esc(t('Group administrator'))}</option></select>` : ''}
    <p></p><button class="block">${esc(t('Save'))}</button>${m.role !== 'owner' && (isAdmin || m.id === data.me) ? `<p></p><button type="button" class="danger block" id="rm">${esc(m.id === data.me ? t('Leave group') : t('Remove from group'))}</button>` : ''}</form>`, (b, close) => {
    $('form', b).onsubmit = guard(async (e) => { e.preventDefault(); const f = new FormData(e.target); await api('PATCH', `/api/groups/${v.group.id}/members/${m.id}`, { name: f.get('name'), ...(f.get('role') ? { role: f.get('role') } : {}) }); close(); reload(); });
    $('#rm', b)?.addEventListener('click', guard(async () => { if (await confirmBox(m.id === data.me ? t('Leave the group?') : t('Remove {name}?', { name: m.name }))) { await api('DELETE', `/api/groups/${v.group.id}/members/${m.id}`); close(); if (m.id === data.me) location.hash = '#/'; else reload(); } }));
  });
}

// ---------- expense: create / edit (works offline), with receipt reading ----------
export function expenseModal(v, meId, e, reload, draft = null, useFund = false) {
  const g = v.group; const cur = g.currency; const editing = !!e;
  const src = e || (draft && { description: draft.description, amount: draft.amount, date: draft.date, category: draft.category, notes: draft.notes, from_pool: !!draft.from_pool, paid_by: draft.paid_by ?? meId, shares: (draft.participants || []).map((m) => ({ member_id: m, share: 0 })), split_type: 'equal', receipt_id: draft.receipt_id }) || null;
  const partsInit = new Map((src?.shares || []).map((s) => [s.member_id, s])); const type0 = src?.split_type || 'equal';
  const valOf = (m) => { const s = partsInit.get(m.id); if (!s || !e) return ''; if (type0 === 'exact') return fromCents(s.share); return type0 === 'percent' ? ((s.share / e.amount) * 100).toFixed(2) : ''; };
  const cats = CAT_NAME();
  let receipt = { blob: null, id: src?.receipt_id ?? null, url: src?.receipt_id ? `/api/receipts/${src.receipt_id}` : null }; // the ticket attached to this expense
  modal(editing ? t('Edit expense') : draft ? t('Review draft') : t('New expense'), `<form id="ef" novalidate><p id="eerr" class="neg" role="alert"></p>
    <div class="expense-amount"><label>${esc(t('Amount ({currency})', { currency: cur }))}</label><input name="amount" placeholder="0.00" inputmode="decimal" required value="${src?.amount ? fromCents(src.amount) : ''}"></div>
    <label>${esc(t('Description'))}</label><input name="description" required maxlength="120" value="${esc(src?.description || '')}" placeholder="${esc(t('Dinner, fuel, rent…'))}">
    <div class="row"><div class="grow">
    <label>${esc(t('Paid by'))}</label><select name="payer">${v.members.map((m) => `<option value="${m.id}" ${(src ? !src.from_pool && src.paid_by === m.id : !useFund && m.id === meId) ? 'selected' : ''}>${esc(m.name)}${m.id === meId ? ` ${esc(t('(you)'))}` : ''}</option>`).join('')}${g.pool_enabled ? `<option value="pool" ${src?.from_pool || useFund ? 'selected' : ''}>💰 ${esc(poolName())}</option>` : ''}</select>
    </div><div class="grow">
    <label>${esc(t('How to split'))}</label><select name="split_type"><option value="equal">${esc(t('Equally'))}</option><option value="shares">${esc(t('By shares (weights)'))}</option><option value="percent">${esc(t('By percentage'))}</option><option value="exact">${esc(t('Exact amounts'))}</option></select>
    </div></div>
    <fieldset class="parts" id="parts"><legend class="muted small">${esc(t('Participants'))}</legend>${v.members.map((m) => `<div class="row"><label class="inline grow" style="margin:0"><input type="checkbox" data-p="${m.id}" ${!src || !src.shares?.length || partsInit.has(m.id) ? 'checked' : ''}> ${esc(m.name)}</label><input data-v="${m.id}" type="text" inputmode="decimal" aria-label="${esc(t('Value for {name}', { name: m.name }))}" value="${esc(valOf(m))}"><span class="muted small" data-calc="${m.id}"></span></div>`).join('')}</fieldset>
    <div id="hint" class="muted small" style="margin-top:4px" aria-live="polite"></div>
    <div class="receipt-entry" id="rcpt"><b>📎 ${esc(t('Receipt'))}</b> <span class="muted small">${esc(t('(optional)'))}</span>
      <div id="rbody"></div><input type="file" id="rfile" accept="image/*" capture="environment" hidden></div>
    <details class="expense-options" ${src ? 'open' : ''}>
      <summary>${esc(t('Date'))} · ${esc(t('Category'))} · ${esc(t('Notes'))}</summary>
<label>${esc(t('Date'))}</label><input type="date" name="date" required value="${src?.date || today()}">
    <label>${esc(t('Category'))}</label><select name="category">${Object.entries(cats).map(([k, vv]) => `<option value="${k}" ${(src?.category || 'other') === k ? 'selected' : ''}>${CAT_ICON[k]} ${esc(vv)}</option>`).join('')}</select>
    <label>${esc(t('Notes'))}</label><input name="notes" maxlength="500" value="${esc(src?.notes || '')}"><p></p>
    </details>
    <div class="row"><button class="grow">${esc(editing ? t('Save') : t('Add expense'))}</button>${editing ? `<button type="button" class="danger" id="del" aria-label="${esc(t('Delete expense'))}">🗑️</button>` : ''}${draft ? `<button type="button" class="ghost" id="ddel">${esc(t('Discard draft'))}</button>` : ''}</div>
    ${net.online ? '' : `<p class="muted small">📴 ${esc(t('No connection: it will be saved on this device and synced automatically.'))}</p>`}</form>`, (b, close) => {
    const f = $('#ef', b); f.split_type.value = type0;
    const drawReceipt = () => {
      const online = net.online; const aiOn = state.config?.ai_receipts && online;
      $('#rbody', b).innerHTML = receipt.url ? `<div class="row" style="margin-top:8px"><img src="${esc(receipt.url)}" alt="${esc(t('Receipt image'))}" style="max-width:96px;max-height:96px;border-radius:8px"><div class="grow"><div class="row" style="flex-wrap:wrap;gap:6px">
          <button type="button" class="sm" id="rlocal">🔍 ${esc(t('Read it here'))}</button><button type="button" class="sm ghost" id="rpersonal">${esc(t('My AI'))}</button>${aiOn ? `<button type="button" class="sm ghost" id="rai">✨ ${esc(t('Server AI'))}</button>` : ''}<button type="button" class="sm ghost" id="rrm">${esc(t('Remove'))}</button></div>
          <div id="rstat" class="muted small" role="status" aria-live="polite" style="margin-top:4px">${esc(t('“Read it here” works on this device: the image is not sent anywhere.'))}</div></div></div>`
        : `<div style="margin-top:8px"><button type="button" class="sm ghost" id="radd">📷 ${esc(t('Add or take a photo'))}</button></div>`;
      $('#radd', b)?.addEventListener('click', () => $('#rfile', b).click());
      $('#rrm', b)?.addEventListener('click', () => { receipt = { blob: null, id: null, url: null }; drawReceipt(); });
      const local = $('#rlocal', b);
      if (local) local.onclick = async () => {
        const current = receipt;
        const st = $('#rstat', b);
        const initialAmount = f.amount.value, initialDate = f.date.value;
        local.disabled = true;
        st.textContent = t('Reading…');
        try {
          const blob = current.blob || await (await fetch(current.url)).blob();
          const r = await readLocally(blob, p => { st.textContent = t('Reading… {percent}%', { percent: Math.round(p * 100) }); });
          if (current !== receipt || !st.isConnected || current.assisted) return;
          fillFrom({ description: r.merchant, date: initialDate === f.date.value && r.date, amount: initialAmount === f.amount.value && r.amount });
          st.textContent = r.amount || r.merchant || r.date ? t('Done. Check the details before saving.') : t('I could not find the details. Please fill them in.');
        } catch { st.textContent = t('I could not find the details. Please fill them in.'); }
        finally { local.disabled = false; current.assisted = false; }
      };
      $('#rpersonal', b)?.addEventListener('click', () => {
        const current = receipt;
        personalReading(g, current, online, (result) => {
          if (current !== receipt) return;
          current.assisted = local.disabled;
          $('#rstat', b).textContent = t('Done. Check the details before saving.');
          if (result.description) f.description.value = result.description;
          fillFrom(result);
        });
      });
      $('#rai', b)?.addEventListener('click', guard(async () => {
        const st = $('#rstat', b); st.textContent = t('Reading with AI…');
        const current = receipt;
        if (!current.id) current.id = await uploadReceipt(g.id, current.blob); // the image goes to the AI provider the administrator configured
        const r = await readWithAi(current.id); if (current !== receipt) return; current.assisted = local.disabled; fillFrom({ description: r.merchant, date: r.date, amount: r.amount, category: r.category }); st.textContent = t('Done. Check the details before saving.'); }));
    };
    const fillFrom = ({ description, date, amount, category }) => { if (description && !f.description.value.trim()) f.description.value = description; if (date) f.date.value = date; if (amount) f.amount.value = fromCents(amount); if (category) f.category.value = category; sync(); };
    $('#rfile', b).onchange = guard(async (ev) => { const file = ev.target.files[0]; if (!file) return; const blob = await prepareImage(file); receipt = { blob, id: null, url: URL.createObjectURL(blob) }; drawReceipt();
      if (net.online && !src && !f.amount.value && !f.description.value && f.date.value === today()) $('#rlocal', b).click();
    });
    drawReceipt();
    const readParts = (st) => $$('[data-p]', b).filter((c) => c.checked).map((c) => { const raw = String($(`[data-v="${c.dataset.p}"]`, b).value).replace(',', '.').trim();
          return { member_id: Number(c.dataset.p), value: st === 'exact' ? Math.round(parseFloat(raw || '0') * 100) : st === 'equal' ? 1 : (parseFloat(raw) || (st === 'shares' ? 1 : 0)) }; });
    const sync = () => {
      const tp_ = f.split_type.value; let total = 0; try { total = parseMoney(f.amount.value || '0'); } catch { /* still typing */ }
      $$('[data-v]', b).forEach((i) => { i.style.display = tp_ === 'equal' ? 'none' : ''; i.placeholder = tp_ === 'shares' ? t('weight') : tp_ === 'percent' ? '%' : '0.00'; i.disabled = !$(`[data-p="${i.dataset.v}"]`, b).checked; });
      const sel = $$('[data-p]', b).filter((c) => c.checked).map((c) => c.dataset.p);
      const vals = Object.fromEntries(sel.map((i) => [i, parseFloat(String($(`[data-v="${i}"]`, b).value).replace(',', '.')) || (tp_ === 'shares' ? 1 : 0)]));
      $$('[data-calc]', b).forEach((s) => { s.textContent = ''; }); const hint = $('#hint', b); hint.textContent = ''; hint.className = 'muted small';
      if (total && sel.length) {
        try {
          for (const { member_id, share } of computeShares(tp_, total, readParts(tp_))) {
            $(`[data-calc="${member_id}"]`, b).textContent = money(share, cur);
          }
        } catch (err) { if (!(err instanceof FinanceError)) throw err; }
      }
      if (tp_ === 'percent') { const s = sel.reduce((a, i) => a + vals[i], 0); hint.textContent = t('Sum: {sum}% (must be 100%)', { sum: s.toFixed(2) }); hint.className = `small ${Math.abs(s - 100) < 0.01 ? 'pos' : 'neg'}`; }
      if (tp_ === 'exact') { const s = sel.reduce((a, i) => a + Math.round(vals[i] * 100), 0); hint.textContent = s === total ? t('Sum: {sum} of {total}', { sum: money(s, cur), total: money(total, cur) }) : t('Sum: {sum} of {total} · {missing} missing', { sum: money(s, cur), total: money(total, cur), missing: money(total - s, cur) }); hint.className = `small ${s === total ? 'pos' : 'neg'}`; }
    };
    f.addEventListener('input', sync); f.addEventListener('change', sync); sync();
    let saving = false;
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      if (saving) return;
      saving = true;
      $('button.grow', f).disabled = true;
      $('#eerr', b).textContent = '';
      try {
        const st = f.split_type.value; if (!f.description.value.trim()) throw new Error(t('Add a description'));
        const parts = readParts(st);
        computeShares(st, parseMoney(f.amount.value), parts);
        const payload = { description: f.description.value.trim(), amount: parseMoney(f.amount.value), date: f.date.value, category: f.category.value, notes: f.notes.value, split_type: st, parts, from_pool: f.payer.value === 'pool', paid_by: f.payer.value === 'pool' ? null : Number(f.payer.value),
          receipt_id: receipt.id ?? null, ...(draft ? { draft_id: draft.id } : {}) };
        if (!editing && matchExpense(v.expenses, payload)) {
          const message = t('Possible duplicate. Save another expense?') + ' ' + payload.description + ' · ' + money(payload.amount, cur) + ' · ' + fmtDate(payload.date);
          if (!await confirmBox(message) || !f.isConnected) return;
        }
        const pendingBlob = receipt.blob && !receipt.id ? receipt.blob : null; // captured offline (or never uploaded): queued with the expense
        const r = await mutate(editing ? { type: 'expense.update', group_id: g.id, target_id: e.id, base_version: typeof e.id === 'number' ? e.version : undefined, payload } : { type: 'expense.create', group_id: g.id, payload }, pendingBlob);
        close(); toast(r.state === 'queued' ? t('Saved on this device · it will sync when you are back online') : r.state === 'conflict' ? t('There is a conflict to review') : t('Saved')); reload();
      } catch (err) { $('#eerr', b).textContent = t(err.message); $('#eerr', b).scrollIntoView({ block: 'nearest' }); }
      finally { saving = false; $('button.grow', f).disabled = false; }
    };
    $('#del', b)?.addEventListener('click', guard(async () => { if (await confirmBox(t('Delete this expense?'))) { const r = await mutate({ type: 'expense.delete', group_id: g.id, target_id: e.id, base_version: typeof e.id === 'number' ? e.version : undefined }); close(); toast(r.state === 'queued' ? t('It will be deleted when you are back online') : t('Deleted')); reload(); } }));
    $('#ddel', b)?.addEventListener('click', guard(async () => { await api('DELETE', `/api/drafts/${draft.id}`); close(); reload(); }));
  });
}

// ---------- reviewing sync conflicts and rejected changes ----------
const LABEL = () => ({ 'expense.create': t('New expense'), 'expense.update': t('Expense change'), 'expense.delete': t('Expense deletion'), 'pool.create': t('Fund movement'), 'pool.delete': t('Movement deletion'), 'settlement.create': t('Payment'), 'settlement.delete': t('Payment deletion') });
export async function reviewModal(reload) {
  const list = (await pendingOps()).filter((o) => o.status !== 'pending');
  if (!list.length) { toast(t('Nothing to review')); return; }
  const why = (o) => (o.status === 'failed' ? t('The server rejected it: {reason}', { reason: o.error }) : o.reason === 'deleted' ? t('Someone deleted this expense while you were editing it.') : t('Someone changed this expense in the meantime (now: “{description}”, {amount}).', { description: o.current?.description, amount: o.current ? (o.current.amount / 100).toFixed(2) : '' }));
  modal(t('Changes to review'), list.map((o) => `<div class="card" data-seq="${o.seq}"><b>${esc(LABEL()[o.type] || o.type)}${o.payload?.description ? `: ${esc(o.payload.description)}` : ''}</b><p class="muted">${esc(why(o))}</p><div class="row" style="flex-wrap:wrap">
    ${o.status === 'conflict' && o.reason === 'modified' ? `<button class="ghost" data-act="keep">${esc(t('Keep the server version'))}</button><button data-act="force">${esc(o.type.endsWith('delete') ? t('Delete anyway') : t('Apply my change'))}</button>` : ''}
    ${o.status === 'conflict' && o.reason === 'deleted' ? `<button class="ghost" data-act="keep">${esc(t('Discard'))}</button><button data-act="recreate">${esc(t('Create as a new expense'))}</button>` : ''}
    ${o.status === 'failed' ? `<button class="ghost" data-act="keep">${esc(t('Discard'))}</button><button data-act="retry">${esc(t('Retry'))}</button>` : ''}</div></div>`).join(''), (b, close) => {
    $$('[data-act]', b).forEach((btn) => (btn.onclick = guard(async () => {
      const o = list.find((x) => String(x.seq) === btn.closest('[data-seq]').dataset.seq); const a = btn.dataset.act;
      if (a === 'keep') await discardOp(o); else if (a === 'force') await retryOp(o, { base_version: o.current?.version }); else if (a === 'recreate') await retryOp(o, { type: 'expense.create', target_id: undefined, base_version: undefined }); else await retryOp(o);
      btn.closest('.card').remove(); if (!$('[data-seq]', b)) close(); reload(); })));
  });
}

// ---------- who pays together: assign people to households ----------
/** people: [{id,name,unit}]; onSave(lists) gets arrays of ids that settle together (2+ people each). */
export function householdsModal(people, onSave) {
  const keys = [...new Set(people.map((p) => p.unit).filter(Boolean))]; const num = (p) => (p.unit ? keys.indexOf(p.unit) + 1 : 0); const max = Math.max(3, Math.ceil(people.length / 2));
  modal(t('Who pays together'), `<form><p class="muted small">${esc(t('Give the same number to the people who settle together. Leave “Alone” for everyone else.'))}</p>${people.map((p) => `<div class="row" style="padding:4px 0"><span class="grow">${esc(p.name)}</span>
    <select data-p="${p.id}" aria-label="${esc(t('Household of {name}', { name: p.name }))}"><option value="0">${esc(t('Alone'))}</option>${Array.from({ length: max }, (_, i) => `<option value="${i + 1}" ${num(p) === i + 1 ? 'selected' : ''}>${esc(t('Household {n}', { n: i + 1 }))}</option>`).join('')}</select></div>`).join('')}<p></p><button class="block">${esc(t('Save'))}</button></form>`, (b, close) => {
    $('form', b).onsubmit = guard(async (e) => { e.preventDefault(); const by = {}; $$('[data-p]', b).forEach((sel) => { if (sel.value !== '0') (by[sel.value] ||= []).push(Number(sel.dataset.p)); });
      const lists = Object.values(by); if (lists.some((l) => l.length < 2)) throw new Error(t('A household needs at least two people')); await onSave(lists); close(); });
  });
}
