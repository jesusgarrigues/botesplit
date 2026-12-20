import { $, $$, esc, state, api, toast, modal, confirmBox, guard, applyTheme, passkeysSupported, registerPasskey, enablePush, disablePush, pushActive, install, isStandalone, isIOS, avatar } from './ui.js';
import { counts, wipeLocal } from './store.js';

export async function profileView({ shell, loading, route }) {
  loading();
  const [prefs, pks, tokens, sessions] = await Promise.all([api('GET', '/api/me/notifications'), passkeysSupported() ? api('GET', '/api/passkeys') : [], api('GET', '/api/tokens'), api('GET', '/api/me/sessions')]);
  const u = state.user; const push = await pushActive();
  const mcpUrl = `${location.origin}/mcp`;
  shell('Tu perfil', `
    <div class="card"><div class="row">${avatar(u.display_name, u.color)}<div class="grow"><b>${esc(u.display_name)}</b><div class="muted small">@${esc(u.username)}${u.role === 'admin' ? ' · <span class="chip">administrador</span>' : ''}</div></div></div>
      <form id="pf"><label>Nombre visible</label><input name="display_name" value="${esc(u.display_name)}" required maxlength="60">
      <label>Email</label><input name="email" type="email" value="${esc(u.email || '')}" autocomplete="email">
      <div class="row"><div class="grow"><label>Moneda por defecto</label><input name="currency" value="${esc(u.currency)}" maxlength="3" style="text-transform:uppercase"></div>
      <div class="grow"><label>Tema</label><select name="theme"><option value="auto">Automático</option><option value="light">Claro</option><option value="dark">Oscuro</option></select></div>
      <div><label>Color</label><input type="color" name="color" value="${esc(u.color)}" style="width:56px"></div></div><p></p><button class="block">Guardar perfil</button></form></div>

    <div class="card"><h3>Avisos</h3>${prefs.length ? `<table><tr><th></th><th class="right">En la app</th><th class="right">Push</th></tr>${prefs.map((p) => `<tr><td>${esc(p.label)}</td>
      <td class="right"><input type="checkbox" aria-label="${esc(p.label)}: en la app" data-n="${p.type}" data-ch="inapp" ${p.inapp ? 'checked' : ''}></td><td class="right"><input type="checkbox" aria-label="${esc(p.label)}: push" data-n="${p.type}" data-ch="push" ${p.push ? 'checked' : ''}></td></tr>`).join('')}</table>` : '<p class="muted">El administrador no ha habilitado ningún aviso.</p>'}
      <p class="muted small">Algunos avisos solo aparecen aquí si el administrador los habilita.</p>
      <button class="${push ? 'ghost' : ''} block" id="push">${push ? '🔕 Desactivar avisos push en este dispositivo' : '🔔 Activar avisos push en este dispositivo'}</button></div>

    <div class="card"><h3>Acceso rápido (huella / rostro)</h3>
      ${passkeysSupported() ? `${pks.map((k) => `<div class="row sb" style="padding:6px 0"><span>🔐 ${esc(k.name)}<div class="muted small">${esc(k.created_at)}</div></span><button class="ghost sm" data-delpk="${esc(k.id)}">Quitar</button></div>`).join('') || '<p class="muted">Aún no has activado ninguno.</p>'}
      <button class="block" id="addpk">➕ Activar en este dispositivo</button>` : '<p class="muted">Este navegador no admite claves de acceso.</p>'}</div>

    <div class="card"><h3>${u.has_password ? 'Cambiar contraseña' : 'Crear contraseña'}</h3><form id="pw">${u.has_password ? '<label>Contraseña actual</label><input type="password" name="current" autocomplete="current-password" required>' : '<p class="muted small">Entras con un proveedor federado; puedes añadir también una contraseña.</p>'}
      <label>Nueva contraseña</label><input type="password" name="password" minlength="10" autocomplete="new-password" required><p class="muted small">Mínimo 10 caracteres. Al cambiarla se cierran tus otras sesiones.</p><button class="block ghost">Guardar contraseña</button></form></div>

    <div class="card"><h3>Conexión MCP (análisis con IA)</h3>
      <p class="muted small">Conecta un asistente (Claude, ChatGPT…) en <b>solo lectura</b> a <b>tus</b> grupos. Aunque seas administrador, por MCP solo se ven los grupos en los que participas.</p>
      <p class="small">URL del servidor MCP:</p><pre>${esc(mcpUrl)}</pre>
      ${tokens.map((t) => `<div class="row sb" style="padding:6px 0"><span>🔑 ${esc(t.name)}<div class="muted small">creado ${esc(t.created_at)} · ${t.last_used ? `usado ${esc(t.last_used)}` : 'sin usar'}${t.expires_at ? ` · caduca ${new Date(t.expires_at).toLocaleDateString()}` : ''}</div></span><button class="ghost sm" data-deltk="${t.id}">Revocar</button></div>`).join('')}
      <button class="block ghost" id="newtk">➕ Crear token de acceso</button></div>

    <div class="card"><h3>Sesiones activas</h3>${sessions.map((s) => `<div class="row sb" style="padding:6px 0"><span>${s.current ? '📍 Esta sesión' : '💻 Otra sesión'}<div class="muted small">${esc(s.ua.slice(0, 60))} · visto ${esc(s.last_seen_at.slice(0, 16).replace('T', ' '))}</div></span>${s.current ? '' : `<button class="ghost sm" data-delses="${s.id}">Cerrar</button>`}</div>`).join('')}</div>

    <div class="card"><h3>Mis datos y privacidad</h3><p class="muted small">Descarga todo lo que Escote guarda sobre ti, o elimina tu cuenta. Los gastos de tus grupos se conservan para los demás, pero tu nombre pasa a «Usuario eliminado».</p>
      <div class="row"><a class="btn ghost grow" href="/api/me/export" download="escote-mis-datos.json">⬇️ Descargar mis datos</a><button class="danger" id="delacc">Eliminar cuenta</button></div></div>

    ${isStandalone() ? '' : `<div class="card"><h3>Instalar como app</h3>${install.prompt ? '<button class="block" id="inst">📲 Instalar Escote</button>' : isIOS() ? '<p>En iPhone/iPad: pulsa <b>Compartir</b> <span style="font-size:1.1em">⎋</span> y luego <b>«Añadir a pantalla de inicio»</b>. Así podrás recibir avisos push y usar Face ID / Touch ID.</p>' : '<p class="muted">En Android/Chrome: menú ⋮ → <b>Instalar aplicación</b>.</p>'}</div>`}
    <button class="ghost block" id="logout">Cerrar sesión</button>`);

  $('[name=theme]').value = u.theme;
  $('#pf').onsubmit = guard(async (e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); f.currency = f.currency.toUpperCase(); state.user = { ...u, ...(await api('PATCH', '/api/me', f)) }; applyTheme(); toast('Perfil guardado'); route(); });
  $$('[data-n]').forEach((c) => (c.onchange = guard(async () => {
    const out = prefs.map((p) => ({ type: p.type, inapp: $(`[data-n="${p.type}"][data-ch=inapp]`).checked, push: $(`[data-n="${p.type}"][data-ch=push]`).checked }));
    await api('PUT', '/api/me/notifications', out); toast('Preferencias guardadas');
  })));
  $('#push').onclick = guard(async () => { if (push) await disablePush(); else await enablePush(); route(); });
  $('#addpk')?.addEventListener('click', guard(async () => { await registerPasskey(navigator.platform || 'Este dispositivo'); toast('Acceso rápido activado'); route(); }));
  $$('[data-delpk]').forEach((b) => (b.onclick = guard(async () => { if (await confirmBox('¿Quitar esta clave de acceso?')) { await api('DELETE', `/api/passkeys/${encodeURIComponent(b.dataset.delpk)}`); route(); } })));
  $('#pw').onsubmit = guard(async (e) => { e.preventDefault(); await api('POST', '/api/me/password', Object.fromEntries(new FormData(e.target))); toast('Contraseña guardada'); route(); });
  $('#inst')?.addEventListener('click', () => install.prompt.prompt());
  $('#logout').onclick = guard(async () => {
    const c = await counts(); if (c.pending + c.attention && !(await confirmBox(`Tienes ${c.pending + c.attention} cambio(s) sin sincronizar. Si cierras sesión ahora se perderán. ¿Cerrar sesión igualmente?`))) return;
    await api('POST', '/api/logout'); await wipeLocal(); state.user = null; location.hash = '#/login'; route(); });
  $$('[data-delses]').forEach((b) => (b.onclick = guard(async () => { await api('DELETE', `/api/me/sessions/${b.dataset.delses}`); route(); })));
  $('#delacc').onclick = () => modal('Eliminar cuenta', `<form><p class="neg"><b>Esta acción no se puede deshacer.</b></p><label>Escribe tu usuario (${esc(u.username)}) para confirmar</label><input name="confirm" required autocomplete="off">${u.has_password ? '<label>Contraseña</label><input type="password" name="password" autocomplete="current-password" required>' : ''}<p></p><button class="danger block">Eliminar mi cuenta definitivamente</button></form>`, (b, close) => {
    $('form', b).onsubmit = guard(async (e) => { e.preventDefault(); await api('DELETE', '/api/me', Object.fromEntries(new FormData(e.target))); close(); await wipeLocal(); state.user = null; location.hash = '#/login'; route(); }); });
  $$('[data-deltk]').forEach((b) => (b.onclick = guard(async () => { if (await confirmBox('¿Revocar este token? Las conexiones que lo usen dejarán de funcionar.')) { await api('DELETE', `/api/tokens/${b.dataset.deltk}`); route(); } })));
  $('#newtk').onclick = () => modal('Nuevo token MCP', '<form><label>Nombre (¿dónde lo usarás?)</label><input name="name" value="Claude" maxlength="60" required><label>Caduca en</label><select name="days"><option value="30">30 días</option><option value="90" selected>90 días</option><option value="365">1 año</option></select><p></p><button class="block">Crear</button></form>', (b, close) => {
    $('form', b).onsubmit = guard(async (e) => { e.preventDefault(); const r = await api('POST', '/api/tokens', { name: new FormData(e.target).get('name'), days: Number(new FormData(e.target).get('days')) }); close();
      modal('Guarda tu token', `<p class="warn"><b>Solo se muestra ahora.</b> Cópialo y guárdalo. Caduca en ${r.expires_in_days} días.</p><pre id="tk">${esc(r.token)}</pre><button class="block" id="cp">Copiar token</button>
        <h3 style="margin-top:14px">Claude Code</h3><pre>claude mcp add --transport http escote ${esc(r.mcp_url)} --header "Authorization: Bearer ${esc(r.token)}"</pre>
        <h3>Otros clientes (JSON)</h3><pre>{"mcpServers":{"escote":{"type":"http","url":"${esc(r.mcp_url)}","headers":{"Authorization":"Bearer ${esc(r.token)}"}}}}</pre>`, (bb) => {
        $('#cp', bb).onclick = guard(async () => { await navigator.clipboard.writeText(r.token); toast('Copiado'); }); });
      route(); });
  });
}
