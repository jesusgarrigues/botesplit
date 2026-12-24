import { meter } from './views/budget.js';
import { recovery } from './recovery.js';
import { phoneField, inviteVerification } from './channels.js';
import { balancesByCurrency } from '/shared/finance.js';
import { icon, $, $$, esc, state, api, signed, toast, modal, guard, applyTheme, autoLabel, passkeysSupported, loginWithPasskey, registerPasskey } from './ui.js';
import { cached, offlineGroups, net, onChange, onSynced, flush, counts, loadMe, saveMe, switchUser } from './store.js';
import { initI18n, setLocale, t, tp, getPref, getLocale, LOCALES, fmtMoney, fmtDateTime } from './i18n.js';
import { groupView, reviewModal } from './views/group.js';
import { consentView } from './views/oauth.js';
import { communityView } from './views/community.js';
import { newGroupModal, newCommunityModal } from './views/newgroup.js';
import { profileView } from './profile.js';
import { adminView } from './admin.js';

const root = $('#app');
let refresh = null;                       // the current view registers here how to redraw itself after a sync
const setRefresh = (fn) => { refresh = fn; };

// ---------- Service Worker (install, offline and new-version notices) ----------
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
  let had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!had) { had = true; return; } const el = document.createElement('div'); el.className = 'toast'; el.innerHTML = `${esc(t('A new version is available.'))} <button class="sm" id="upd">${esc(t('Update'))}</button>`; $('#toasts').append(el); $('#upd', el).onclick = () => location.reload(); });
}

// ---------- status bar: offline / syncing / needs review ----------
async function renderNetbar() {
  const bar = $('#netbar'); if (!state.user) { bar.hidden = true; return; }
  const { pending, attention } = await counts();
  let html = '';
  if (attention) html = `⚠️ ${esc(tp('{count} change needs your review', '{count} changes need your review', attention))} <button class="sm" id="nb-rev">${esc(t('Review'))}</button>`;
  else if (!net.online) html = `📴 ${esc(t('Offline'))}${pending ? ` · ${esc(tp('{count} change waiting to sync', '{count} changes waiting to sync', pending))}` : ` · ${esc(t('you can keep adding expenses'))}`}`;
  else if (pending) html = `🔄 ${esc(tp('Syncing {count} change…', 'Syncing {count} changes…', pending))} <button class="sm" id="nb-sync">${esc(t('Retry'))}</button>`;
  bar.hidden = !html; bar.className = `netbar${net.online ? '' : ' off'}${attention ? ' warn' : ''}`; bar.innerHTML = html;
  $('#nb-rev')?.addEventListener('click', () => reviewModal(() => refresh?.()));
  $('#nb-sync')?.addEventListener('click', () => flush());
}
onChange(() => renderNetbar());
let rt; onSynced(() => { clearTimeout(rt); rt = setTimeout(() => refresh?.(), 250); });

// ---------- general layout ----------
function shell(title, body, { back, admin, actions = '' } = {}) {
  const nav = (href, ico, label, on, extra = '') => `<a href="${href}" ${on ? 'aria-current="page"' : ''} class="${on ? 'on' : ''}"><span aria-hidden="true">${ico}</span>${esc(label)}${extra}</a>`;
  const r = location.hash;
  root.innerHTML = `${admin ? `<div class="admin-banner" role="note">${esc(t('Administration area · you can see all groups'))}</div>` : ''}
    <header class="top">${back ? `<a href="${back}" class="icon" aria-label="${esc(t('Back'))}" style="font-size:1.4rem;color:var(--text)"><span aria-hidden="true" class="flip">←</span></a>` : '<img width="36" height="36" src="/icons/icon.svg" alt="">'}<h1>${esc(title)}</h1>${actions}</header>
    <main id="main" tabindex="-1" class="wrap">${body}</main>
    <nav class="nav" aria-label="${esc(t('Main'))}">${nav('#/', icon('groups'), t('Groups'), r === '' || r === '#/' || r.startsWith('#/g/') || r.startsWith('#/c/'))}
      ${nav('#/notifications', icon('bell'), t('Alerts'), r === '#/notifications', state.unread ? `<b class="badge" aria-label="${esc(t('{count} unread', { count: state.unread }))}">${state.unread}</b>` : '')}
      ${nav('#/profile', icon('profile'), t('Profile'), r === '#/profile')}${state.user.role === 'admin' ? nav('#/admin', icon('admin'), t('Admin'), r.startsWith('#/admin')) : ''}</nav>`;
  document.title = `${title} · ${state.config?.app_name || 'BoteSplit'}`;
  autoLabel(root); renderNetbar();
}
const loading = () => { root.innerHTML = `<p class="boot" role="status">${esc(t('Loading…'))}</p>`; };
export { shell, loading };

/** Language picker used on the sign-in screen (before there is a profile). */
const langSelect = () => `<label class="sr-only" for="lang">${esc(t('Language'))}</label><select id="lang" class="lang">${[['auto', t('Automatic (device language)')], ...LOCALES.map((l) => [l.code, l.name])].map(([c, n]) => `<option value="${c}" ${getPref() === c ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`;

// ---------- sign-in ----------
async function authView(params) {
  const cfg = state.config; let mode = cfg.first_run ? 'register' : 'login';
  const draw = () => {
    root.innerHTML = `<main id="main" class="auth"><div style="text-align:end">${langSelect()}</div><img class="logo" src="/icons/icon-192.png" alt=""><h1>${esc(cfg.app_name)}</h1>
      <p class="sub">${esc(cfg.first_run ? t('Create the administrator account to get started') : t('Split expenses and manage your shared fund'))}</p>
      ${state.sessionExpired ? `<div class="card warn" role="status">${esc(t('Your session expired. Sign in again: pending changes on this device are kept and will sync.'))}</div>` : ''}
      ${params.get('error') ? `<div class="card neg" role="alert">${esc(params.get('error'))}</div>` : ''}
      ${!net.online ? `<div class="card warn" role="status">📴 ${esc(t('You are offline: you need internet to sign in.'))}</div>` : ''}
      <div class="card">
      ${passkeysSupported() && !cfg.first_run ? `<button class="block" id="pk">${icon('lock')} ${esc(t('Sign in with fingerprint or face'))}</button><div class="sep">${esc(t('or'))}</div>` : ''}
      ${cfg.password_login || cfg.first_run ? `<form id="f"><label>${esc(t('Username'))}</label><input name="username" autocomplete="username" autocapitalize="none" required minlength="3">
        ${mode === 'register' ? `<label>${esc(t('Display name'))}</label><input name="display_name" autocomplete="name"><label>${esc(t('Email (optional)'))}</label><input name="email" type="email" autocomplete="email" maxlength="120">${phoneField()}` : ''}
        <label>${esc(t('Password'))}</label><input name="password" type="password" autocomplete="${mode === 'register' ? 'new-password' : 'current-password'}" required minlength="${mode === 'register' ? 10 : 1}" ${mode === 'register' ? 'aria-describedby="pwh"' : ''}>
        ${mode === 'register' ? `<p id="pwh" class="muted small">${esc(t('At least 10 characters. A long phrase is better than a “weird” password.'))}</p>` : ''}
        <p></p><button class="block">${esc(mode === 'register' ? t('Create account') : t('Sign in'))}</button></form>
        ${mode === 'login' && cfg.channels?.email ? `<button class="ghost block" id="forgot">${esc(t('Forgot your password?'))}</button>` : ''}
        ${cfg.registration_enabled && !cfg.first_run ? `<p class="muted" style="text-align:center">${mode === 'login' ? `${esc(t('No account yet?'))} <a href="#" id="sw">${esc(t('Register'))}</a>` : `${esc(t('Already have an account?'))} <a href="#" id="sw">${esc(t('Sign in'))}</a>`}</p>` : ''}` : ''}
      ${cfg.providers.length ? `<div class="sep">${esc(t('federated sign-in'))}</div>${cfg.providers.map((p) => `<a class="btn block ghost" href="/auth/oidc/${esc(p.slug)}/login">${esc(t('Continue with {provider}', { provider: p.name }))}</a>`).join('')}` : ''}
      </div></main>`;
    autoLabel(root);
    $('#lang').onchange = async (e) => { await setLocale(e.target.value); state.config = (await cached('/api/config')).data; draw(); };
    $('#forgot')?.addEventListener('click', () => recovery($('#f')));
    $('#sw')?.addEventListener('click', (e) => { e.preventDefault(); mode = mode === 'login' ? 'register' : 'login'; draw(); });
    $('#pk')?.addEventListener('click', guard(async () => { state.user = await loginWithPasskey(); await afterLogin(); }));
    $('#f')?.addEventListener('submit', guard(async (e) => { e.preventDefault(); state.user = await api('POST', mode === 'register' ? '/api/register' : '/api/login', Object.fromEntries(new FormData(e.target))); await afterLogin(); if (mode === 'register') inviteVerification(); }));
  };
  draw();
}
/** Applies the profile language after sign-in (and tells the server which language this device is using, for notifications). */
async function applyUserLocale() {
  const u = state.user; if (!u) return;
  if (u.locale_pref && u.locale_pref !== 'auto') { if (getPref() !== u.locale_pref) await setLocale(u.locale_pref); } else if (getPref() !== 'auto') await setLocale('auto');
  if (net.online && u.locale !== getLocale()) api('PATCH', '/api/me', { locale: getLocale() }).then((me) => { state.user = { ...state.user, ...me }; }).catch(() => {});
}
async function afterLogin() {
  state.sessionExpired = false; await switchUser(state.user); await applyUserLocale();
  state.config = (await cached('/api/config')).data; applyTheme(); await refreshUnread(); flush();
  location.hash = '#/'; route();
}
async function refreshUnread() { try { state.unread = (await api('GET', '/api/notifications')).unread; } catch { /* offline */ } }

// ---------- group list ----------
// Keep obligations separate even when the net balance is zero.
function wallet(groups) {
  return [...balancesByCurrency(groups)].map(([cur, { credit, debt }]) => `
    <section class="wallet">
      <div class="row sb"><span>${esc(t('Your balance'))}</span><strong>${esc(cur)}</strong></div>
      <div class="balance">${signed(credit - debt, cur)}</div>
      <div class="breakdown">
        <div><span>${esc(t('you are owed'))}</span><b>${esc(fmtMoney(credit, cur))}</b></div>
        <div><span>${esc(t('you owe'))}</span><b>${esc(fmtMoney(debt, cur))}</b></div>
      </div>
    </section>`).join('');
}

async function groupsView() {
  if (!['', '#/'].includes(location.hash.split('?')[0])) return;
  setRefresh(groupsView); loading();
  const { data, stale } = await cached('/api/groups');
  const groups = stale ? await offlineGroups(data) : data;
  const actions = net.online ? await api('GET', '/api/actions').catch(() => []) : [];
  const { data: communities } = await cached('/api/communities').catch(() => ({ data: [] }));
  const pks = passkeysSupported() && net.online ? await api('GET', '/api/passkeys').catch(() => []) : [];
  let dismissed = true;
  try { dismissed = !!localStorage.getItem('pk-dismissed'); } catch { /* No persistent preferences. */ }
  const offerPk = passkeysSupported() && net.online && !pks.length && !dismissed;
  if (!['', '#/'].includes(location.hash.split('?')[0])) return;
  shell(state.config.app_name, `${stale ? `<div class="card warn" role="status">📴 ${esc(t('Showing data saved on this device.'))}</div>` : ''}
    ${actions.length ? `<div class="card" role="region" aria-label="${esc(t('Proposed by an assistant'))}"><h3>🤖 ${esc(t('Proposed by an assistant'))}</h3>${actions.map((a) => `<div class="row sb" style="padding:6px 0"><span>${esc(a.summary)}<span class="muted small" style="display:block">${esc(a.app || '')}</span></span><span class="row"><button class="sm" data-act-ok="${a.id}">${esc(t('Confirm'))}</button><button class="ghost sm" data-act-no="${a.id}">${esc(t('Reject'))}</button></span></div>`).join('')}</div>` : ''}
    ${wallet(groups)}
    <div class="wallet-shortcuts">
      ${groups.some(g => !g.archived) ? `<button id="quick-add">${icon('plus')}${esc(t('Add'))}</button>` : ''}
      <button id="new">${icon('groups')}${esc(t('Group or fund'))}</button>
      <button id="join">${icon('link')}${esc(t('Join with a code'))}</button>
      <button id="newc">${icon('home')}${esc(t('New community'))}</button>
    </div>
    ${communities.length ? `<h2 class="section-title">${esc(t('Communities'))}</h2>${communities.map((c) => `<a href="#/c/${c.id}" class="card item" style="display:flex;color:inherit"><span class="cat" aria-hidden="true">${icon('home')}</span><span class="grow"><b>${esc(c.name)}</b> <span class="chip">${esc(c.currency)}</span><span class="muted small" style="display:block">${esc(tp('{count} group', '{count} groups', c.groups))} · ${esc(tp('{count} person', '{count} people', c.people))}</span></span></a>`).join('')}` : ''}
    <h2 class="section-title">${esc(t('Groups'))}</h2>
    ${groups.length ? groups.map(g => `<a href="#/g/${g.id}?start=${g.pool_enabled ? 'fund' : 'group'}" class="card group-tile ${g.pool_enabled ? 'fund-tile' : ''}">
      <div class="row sb"><span class="chip">${esc(g.pool_enabled ? t('Common fund') : t('Group'))}</span>
        ${g.archived ? `<span class="chip gray">${esc(t('archived'))}</span>` : ''}<span class="small muted">${esc(tp('{count} member', '{count} members', g.members))}</span></div>
      <b class="tile-title">${esc(g.name)}</b>
      <div class="tile-balances"><div><span class="small muted">${esc(g.pool_enabled ? t('Fund balance') : t('Total spent'))}</span>
        <b>${esc(fmtMoney(g.pool_enabled ? g.pool_balance : g.total_spent, g.currency))}</b></div>
        <div><span class="small muted">${esc(t('Your balance'))}</span>${signed(g.my_balance, g.currency)}</div></div>
      ${meter(g.budgets?.total, g.total_spent, g.currency)}</a>`).join('')
      : `<div class="empty card"><div class="cat">${icon('groups')}</div>${esc(t('You are not in any group yet.'))}<br>${esc(t('Create one or join with an invitation link.'))}</div>`}
    ${offerPk ? `<div class="card"><b>${icon('lock')} ${esc(t('Quick access'))}</b><p class="muted">${esc(t('Next time, sign in with your fingerprint or face, without typing the password.'))}</p><div class="row"><button id="pk-on" class="grow">${esc(t('Turn on'))}</button><button id="pk-no" class="ghost">${esc(t('Not now'))}</button></div></div>` : ''}
`);
  $$('[data-act-ok]').forEach((b) => (b.onclick = guard(async () => { await api('POST', `/api/actions/${b.dataset.actOk}/confirm`); toast(t('Done')); groupsView(); })));
  $$('[data-act-no]').forEach((b) => (b.onclick = guard(async () => { await api('DELETE', `/api/actions/${b.dataset.actNo}`); groupsView(); })));
  $('#pk-on')?.addEventListener('click', guard(async () => { await registerPasskey(navigator.platform || t('This device')); toast(t('Quick access turned on')); groupsView(); }));
  $('#pk-no')?.addEventListener('click', () => { localStorage.setItem('pk-dismissed', '1'); groupsView(); });
  $('#quick-add')?.addEventListener('click', () => {
    const active = groups.filter(g => !g.archived);
    modal(t('Add'), `<label>${esc(t('Group or fund'))}<select id="target-group">${active.map(g => `<option value="${g.id}">${esc(g.name)} · ${esc(g.currency)}</option>`).join('')}</select></label>
      <div class="action-grid">${[['expense', t('Expense'), '＋'], ['receipt', t('Receipt'), '▤'], ['deposit', t('Deposit'), '↓'], ['payment', t('Record payment'), '⇄']].map(([key, label, glyph]) =>
        `<button class="ghost" data-quick="${key}"><span aria-hidden="true">${glyph}</span>${esc(label)}</button>`).join('')}</div>`, (body, close) => {
      const target = $('#target-group', body);
      target.onchange = () => { $('[data-quick=deposit]', body).hidden = !active[target.selectedIndex].pool_enabled; };
      target.onchange();
      $$('[data-quick]', body).forEach(btn => { btn.onclick = () => {
        close();
        location.hash = '#/g/' + target.value + '?start=' + btn.dataset.quick;
      }; });
    });
  });
  $('#new').onclick = () => newGroupModal({ communities, onDone: (id, mode) => { location.hash = `#/g/${id}?start=${mode}`; } });
  $('#newc').onclick = () => newCommunityModal({ onDone: (id) => { location.hash = `#/c/${id}`; } });
  $('#join').onclick = () => modal(t('Join a group'), `<form><label>${esc(t('Invitation code or link'))}</label><input name="code" required><p></p><button class="block">${esc(t('Continue'))}</button></form>`, (b, close) => {
    $('form', b).onsubmit = (e) => { e.preventDefault(); const v = new FormData(e.target).get('code').trim(); close(); location.hash = `#/join/${v.split('/').pop()}`; };
  });
}

async function joinView(code) {
  loading(); const g = await api('GET', `/api/join/${encodeURIComponent(code)}`);
  if (g.already) { location.hash = `#/g/${g.id}`; return; }
  shell(t('Invitation'), `<div class="card"><h2>${esc(g.name)}</h2><p class="muted">${esc(t('You have been invited to this group.'))}</p>
    ${g.ghosts.length ? `<label>${esc(t('Are you one of these participants?'))}</label><select id="claim"><option value="">${esc(t('No, I am new'))}</option>${g.ghosts.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select>` : ''}
    <p></p><button class="block" id="ok">${esc(t('Join'))}</button></div>`, { back: '#/' });
  $('#ok').onclick = guard(async () => { const r = await api('POST', `/api/join/${encodeURIComponent(code)}`, { claim_member_id: Number($('#claim')?.value) || undefined }); location.hash = `#/g/${r.id}`; });
}

async function notificationsView() {
  loading(); const n = await api('GET', '/api/notifications'); await api('POST', '/api/notifications/read'); state.unread = 0;
  shell(t('Alerts'), n.items.length ? `<div class="card">${n.items.map((i) => `<a class="item" href="${esc(i.url?.startsWith('/') ? i.url : '#/')}" style="color:inherit;${i.read ? 'opacity:.75' : ''}"><span class="cat" aria-hidden="true">🔔</span><span class="grow"><b>${esc(i.title)}</b><span class="muted" style="display:block">${esc(i.body)}</span><span class="muted small">${esc(fmtDateTime(`${i.created_at.replace(' ', 'T')}Z`))}</span></span></a>`).join('')}</div>` : `<div class="empty card"><div class="cat">${icon('groups')}</div>${esc(t('You have no alerts.'))}</div>`);
}

// ---------- router ----------
async function route() {
  const hash = location.hash.replace(/^#/, '') || '/'; const [path, qs] = hash.split('?'); const params = new URLSearchParams(qs || '');
  refresh = null;
  try {
    if (!state.config) state.config = (await cached('/api/config')).data;
    if (!state.user) {
      try { state.user = await api('GET', '/api/me'); await saveMe(state.user); await refreshUnread(); await applyUserLocale(); }
      catch (e) { if (e.offline) state.user = await loadMe() ?? null; else state.user = null; } // offline: use the last user of this device
    }
    applyTheme();
    if (!state.user) { if ((path.startsWith('/g/') && params.get('start') === 'payment') || path.startsWith('/join/') || path.startsWith('/oauth/')) sessionStorage.setItem('after-login', location.hash); $('#netbar').hidden = true; return authView(params); }
    flush();
    const back = sessionStorage.getItem('after-login');
    if (back) { sessionStorage.removeItem('after-login'); if (back !== location.hash) { location.hash = back; return; } }
    let m;
    if (path === '/login') { location.hash = '#/'; return; }
    if (path === '/' || path === '') return await groupsView();
    if ((m = path.match(/^\/g\/(\d+)$/))) return await groupView(m[1], { shell, loading, setRefresh });
    if (path === '/oauth/consent') return await consentView(params, { shell });
    if ((m = path.match(/^\/c\/(\d+)$/))) return await communityView(m[1], { shell, loading, setRefresh });
    if ((m = path.match(/^\/join\/(.+)$/))) return await joinView(decodeURIComponent(m[1]));
    if (path === '/notifications') return await notificationsView();
    if (path === '/profile') return await profileView({ shell, loading, route, setRefresh });
    if (path.startsWith('/admin')) return await adminView({ shell, loading, route, path });
    location.hash = '#/';
  } catch (e) {
    if (!state.config || !state.user) {
      root.innerHTML = `<main id="main" class="auth" tabindex="-1">
        <img class="logo" src="/icons/icon-192.png" alt=""><h1>BoteSplit</h1>
        <div class="card"><p role="alert">${esc(e.name === 'TimeoutError' ? t('Internal error') : e.message || t('Internal error'))}</p>
        <button id="retry-start" class="block">${esc(t('Retry'))}</button></div></main>`;
      $('#retry-start').onclick = () => { loading(); route(); };
    } else if (!$('#main')) {
      shell('BoteSplit', `<div class="card neg" role="alert">${esc(e.message)}</div><button id="retry-start">${esc(t('Retry'))}</button> <a class="btn" href="#/">${esc(t('Back'))}</a>`);
      $('#retry-start').onclick = route;
    } else toast(e.message, true);
  }
  $('#main')?.focus({ preventScroll: true });
}
addEventListener('hashchange', route);
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);
initI18n().then(route, route);
