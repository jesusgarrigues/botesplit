import { $, esc, state, api, money, signed, toast, modal, guard, applyTheme, autoLabel, passkeysSupported, loginWithPasskey, registerPasskey } from './ui.js';
import { cached, net, onChange, onSynced, flush, counts, loadMe, saveMe, switchUser } from './store.js';
import { groupView, reviewModal } from './views/group.js';
import { profileView } from './profile.js';
import { adminView } from './admin.js';

const root = $('#app');
let refresh = null;                       // la vista actual registra aquí cómo repintarse tras sincronizar
const setRefresh = (fn) => { refresh = fn; };

// ---------- Service Worker (instalación, offline y avisos de versión nueva) ----------
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
  let had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!had) { had = true; return; } const t = document.createElement('div'); t.className = 'toast'; t.innerHTML = 'Hay una versión nueva. <button class="sm" id="upd">Actualizar</button>'; $('#toasts').append(t); $('#upd', t).onclick = () => location.reload(); });
}

// ---------- barra de estado: sin conexión / pendiente / revisión ----------
async function renderNetbar() {
  const bar = $('#netbar'); if (!state.user) { bar.hidden = true; return; }
  const { pending, attention } = await counts();
  let html = '';
  if (attention) html = `⚠️ ${attention} cambio${attention > 1 ? 's' : ''} necesita${attention > 1 ? 'n' : ''} tu revisión <button class="sm" id="nb-rev">Revisar</button>`;
  else if (!net.online) html = `📴 Sin conexión${pending ? ` · ${pending} cambio${pending > 1 ? 's' : ''} pendiente${pending > 1 ? 's' : ''} de sincronizar` : ' · puedes seguir añadiendo gastos'}`;
  else if (pending) html = `🔄 Sincronizando ${pending} cambio${pending > 1 ? 's' : ''}… <button class="sm" id="nb-sync">Reintentar</button>`;
  bar.hidden = !html; bar.className = `netbar${net.online ? '' : ' off'}${attention ? ' warn' : ''}`; bar.innerHTML = html;
  $('#nb-rev')?.addEventListener('click', () => reviewModal(() => refresh?.()));
  $('#nb-sync')?.addEventListener('click', () => flush());
}
onChange(() => renderNetbar());
let rt; onSynced(() => { clearTimeout(rt); rt = setTimeout(() => refresh?.(), 250); });

// ---------- estructura general ----------
function shell(title, body, { back, admin, actions = '' } = {}) {
  const nav = (href, ico, label, on, extra = '') => `<a href="${href}" ${on ? 'aria-current="page"' : ''} class="${on ? 'on' : ''}"><span aria-hidden="true">${ico}</span>${label}${extra}</a>`;
  const r = location.hash;
  root.innerHTML = `${admin ? '<div class="admin-banner" role="note">Zona de administración · ves todos los grupos</div>' : ''}
    <header class="top">${back ? `<a href="${back}" class="icon" aria-label="Volver" style="font-size:1.4rem;color:var(--text)"><span aria-hidden="true">←</span></a>` : ''}<h1>${esc(title)}</h1>${actions}</header>
    <main id="main" tabindex="-1" class="wrap">${body}</main>
    <nav class="nav" aria-label="Principal">${nav('#/', '👥', 'Grupos', r === '' || r === '#/' || r.startsWith('#/g/'))}
      ${nav('#/avisos', '🔔', 'Avisos', r === '#/avisos', state.unread ? `<b class="badge" aria-label="${state.unread} sin leer">${state.unread}</b>` : '')}
      ${nav('#/perfil', '👤', 'Perfil', r === '#/perfil')}${state.user.role === 'admin' ? nav('#/admin', '🛠️', 'Admin', r.startsWith('#/admin')) : ''}</nav>`;
  document.title = `${title} · ${state.config?.app_name || 'Escote'}`;
  autoLabel(root); renderNetbar();
}
const loading = () => { root.innerHTML = '<p class="boot" role="status">Cargando…</p>'; };
export { shell, loading };

// ---------- acceso ----------
async function authView(params) {
  const cfg = state.config; let mode = cfg.first_run ? 'register' : 'login';
  const draw = () => {
    root.innerHTML = `<main id="main" class="auth"><img class="logo" src="/icons/icon-192.png" alt=""><h1>${esc(cfg.app_name)}</h1>
      <p class="sub">${cfg.first_run ? 'Crea la cuenta de administrador para empezar' : 'Reparte gastos y gestiona vuestro fondo común'}</p>
      ${state.sessionExpired ? '<div class="card warn" role="status">Tu sesión ha caducado. Entra de nuevo: los cambios pendientes de este dispositivo se conservan y se sincronizarán.</div>' : ''}
      ${params.get('error') ? `<div class="card neg" role="alert">${esc(params.get('error'))}</div>` : ''}
      ${!net.online ? '<div class="card warn" role="status">📴 Sin conexión: necesitas internet para iniciar sesión.</div>' : ''}
      <div class="card">
      ${passkeysSupported() && !cfg.first_run ? '<button class="block" id="pk">🔐 Entrar con huella o rostro</button><div class="sep">o</div>' : ''}
      ${cfg.password_login || cfg.first_run ? `<form id="f"><label>Usuario</label><input name="username" autocomplete="username" autocapitalize="none" required minlength="3">
        ${mode === 'register' ? '<label>Nombre visible</label><input name="display_name" autocomplete="name"><label>Email (opcional)</label><input name="email" type="email" autocomplete="email">' : ''}
        <label>Contraseña</label><input name="password" type="password" autocomplete="${mode === 'register' ? 'new-password' : 'current-password'}" required minlength="${mode === 'register' ? 10 : 1}" ${mode === 'register' ? 'aria-describedby="pwh"' : ''}>
        ${mode === 'register' ? '<p id="pwh" class="muted small">Mínimo 10 caracteres. Una frase larga es mejor que una contraseña «rara».</p>' : ''}
        <p></p><button class="block">${mode === 'register' ? 'Crear cuenta' : 'Entrar'}</button></form>
        ${cfg.registration_enabled && !cfg.first_run ? `<p class="muted" style="text-align:center">${mode === 'login' ? '¿No tienes cuenta? <a href="#" id="sw">Regístrate</a>' : '¿Ya tienes cuenta? <a href="#" id="sw">Entra</a>'}</p>` : ''}` : ''}
      ${cfg.providers.length ? `<div class="sep">acceso federado</div>${cfg.providers.map((p) => `<a class="btn block ghost" href="/auth/oidc/${esc(p.slug)}/login">Continuar con ${esc(p.name)}</a>`).join('')}` : ''}
      </div></main>`;
    autoLabel(root);
    $('#sw')?.addEventListener('click', (e) => { e.preventDefault(); mode = mode === 'login' ? 'register' : 'login'; draw(); });
    $('#pk')?.addEventListener('click', guard(async () => { state.user = await loginWithPasskey(); await afterLogin(); }));
    $('#f')?.addEventListener('submit', guard(async (e) => { e.preventDefault(); state.user = await api('POST', mode === 'register' ? '/api/register' : '/api/login', Object.fromEntries(new FormData(e.target))); await afterLogin(); }));
  };
  draw();
}
async function afterLogin() {
  state.sessionExpired = false; await switchUser(state.user);
  state.config = (await cached('/api/config')).data; applyTheme(); await refreshUnread(); flush();
  location.hash = '#/'; route();
}
async function refreshUnread() { try { state.unread = (await api('GET', '/api/notifications')).unread; } catch { /* sin red */ } }

// ---------- lista de grupos ----------
async function groupsView() {
  setRefresh(groupsView); loading();
  const { data: groups, stale } = await cached('/api/groups');
  const pks = passkeysSupported() && net.online ? await api('GET', '/api/passkeys').catch(() => []) : [];
  const offerPk = passkeysSupported() && net.online && !pks.length && !localStorage.getItem('pk-dismissed');
  shell(state.config.app_name, `${stale ? '<div class="card warn" role="status">📴 Mostrando datos guardados en este dispositivo.</div>' : ''}
    ${offerPk ? '<div class="card"><b>🔐 Acceso rápido</b><p class="muted">Entra la próxima vez con tu huella o rostro, sin escribir la contraseña.</p><div class="row"><button id="pk-on" class="grow">Activar</button><button id="pk-no" class="ghost">Ahora no</button></div></div>' : ''}
    ${groups.length ? groups.map((g) => `<a href="#/g/${g.id}" class="card item" style="display:flex;color:inherit;${g.archived ? 'opacity:.7' : ''}"><span class="cat" aria-hidden="true">👥</span><span class="grow"><b>${esc(g.name)}</b> ${g.archived ? '<span class="chip gray">archivado</span>' : ''}
      <span class="muted small" style="display:block">${g.members} miembros · gastado ${money(g.total_spent, g.currency)}${g.pool_enabled ? ` · fondo ${money(g.pool_balance, g.currency)}` : ''}</span></span>
      <span class="right">${signed(g.my_balance, g.currency)}<span class="muted small" style="display:block">${g.my_balance > 0 ? 'te deben' : g.my_balance < 0 ? 'debes' : 'al día'}</span></span></a>`).join('')
      : '<div class="empty card">Aún no estás en ningún grupo.<br>Crea uno o únete con un enlace de invitación.</div>'}
    <div class="row"><button class="grow" id="new">➕ Nuevo grupo</button><button class="ghost grow" id="join">🔗 Unirme con código</button></div>`);
  $('#pk-on')?.addEventListener('click', guard(async () => { await registerPasskey(navigator.platform || 'Este dispositivo'); toast('Acceso rápido activado'); groupsView(); }));
  $('#pk-no')?.addEventListener('click', () => { localStorage.setItem('pk-dismissed', '1'); groupsView(); });
  $('#new').onclick = () => modal('Nuevo grupo', `<form><label>Nombre</label><input name="name" required maxlength="80" placeholder="Viaje a Lisboa, Piso, Cena de Navidad…">
    <label>Descripción (opcional)</label><input name="description" maxlength="300"><label>Moneda</label><input name="currency" value="${esc(state.user.currency)}" maxlength="3" style="text-transform:uppercase">
    <label class="inline"><input type="checkbox" name="pool" checked> Usar fondo común (aportaciones previas de todos)</label><p></p><button class="block">Crear grupo</button></form>`, (b, close) => {
    $('form', b).onsubmit = guard(async (e) => { e.preventDefault(); const f = new FormData(e.target); const r = await api('POST', '/api/groups', { name: f.get('name'), description: f.get('description'), currency: String(f.get('currency')).toUpperCase(), pool_enabled: f.has('pool') }); close(); location.hash = `#/g/${r.id}`; });
  });
  $('#join').onclick = () => modal('Unirme a un grupo', '<form><label>Código o enlace de invitación</label><input name="code" required><p></p><button class="block">Continuar</button></form>', (b, close) => {
    $('form', b).onsubmit = (e) => { e.preventDefault(); const v = new FormData(e.target).get('code').trim(); close(); location.hash = `#/join/${v.split('/').pop()}`; };
  });
}

async function joinView(code) {
  loading(); const g = await api('GET', `/api/join/${encodeURIComponent(code)}`);
  if (g.already) { location.hash = `#/g/${g.id}`; return; }
  shell('Invitación', `<div class="card"><h2>${esc(g.name)}</h2><p class="muted">Te han invitado a este grupo.</p>
    ${g.ghosts.length ? `<label>¿Eres alguno de estos participantes ya creados?</label><select id="claim"><option value="">No, soy nuevo</option>${g.ghosts.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select>` : ''}
    <p></p><button class="block" id="ok">Unirme</button></div>`, { back: '#/' });
  $('#ok').onclick = guard(async () => { const r = await api('POST', `/api/join/${encodeURIComponent(code)}`, { claim_member_id: Number($('#claim')?.value) || undefined }); location.hash = `#/g/${r.id}`; });
}

async function notificationsView() {
  loading(); const n = await api('GET', '/api/notifications'); await api('POST', '/api/notifications/read'); state.unread = 0;
  shell('Avisos', n.items.length ? `<div class="card">${n.items.map((i) => `<a class="item" href="${esc(i.url?.startsWith('/') ? i.url : '#/')}" style="color:inherit;${i.read ? 'opacity:.75' : ''}"><span class="cat" aria-hidden="true">🔔</span><span class="grow"><b>${esc(i.title)}</b><span class="muted" style="display:block">${esc(i.body)}</span><span class="muted small">${esc(i.created_at)} UTC</span></span></a>`).join('')}</div>` : '<div class="empty card">No tienes avisos.</div>');
}

// ---------- enrutador ----------
async function route() {
  const hash = location.hash.replace(/^#/, '') || '/'; const [path, qs] = hash.split('?'); const params = new URLSearchParams(qs || '');
  refresh = null;
  try {
    if (!state.config) state.config = (await cached('/api/config')).data;
    if (!state.user) {
      try { state.user = await api('GET', '/api/me'); await saveMe(state.user); await refreshUnread(); }
      catch (e) { if (e.offline) state.user = await loadMe() ?? null; else state.user = null; } // sin red: se usa el último usuario del dispositivo
    }
    applyTheme();
    if (!state.user) { if (path.startsWith('/join/')) sessionStorage.setItem('after-login', location.hash); $('#netbar').hidden = true; return authView(params); }
    flush();
    const back = sessionStorage.getItem('after-login');
    if (back) { sessionStorage.removeItem('after-login'); if (back !== location.hash) { location.hash = back; return; } }
    let m;
    if (path === '/login') { location.hash = '#/'; return; }
    if (path === '/' || path === '') return await groupsView();
    if ((m = path.match(/^\/g\/(\d+)$/))) return await groupView(m[1], { shell, loading, setRefresh });
    if ((m = path.match(/^\/join\/(.+)$/))) return await joinView(decodeURIComponent(m[1]));
    if (path === '/avisos') return await notificationsView();
    if (path === '/perfil') return await profileView({ shell, loading, route, setRefresh });
    if (path.startsWith('/admin')) return await adminView({ shell, loading, route, path });
    location.hash = '#/';
  } catch (e) { toast(e.message, true); if (!state.user) authView(params); else if (!$('#main')) shell('Escote', `<div class="card neg" role="alert">${esc(e.message)}</div><a class="btn" href="#/">Volver</a>`); }
  $('#main')?.focus({ preventScroll: true });
}
addEventListener('hashchange', route);
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);
route();
