import { $, $$, esc, state, api, money, signed, toast, modal, confirmBox, guard, fdate, CAT_ICON } from './ui.js';

let tab = 'resumen';
export async function adminView({ shell, loading, route }) {
  loading();
  const tabs = [['resumen', 'Resumen'], ['grupos', 'Grupos'], ['usuarios', 'Usuarios'], ['ajustes', 'Ajustes'], ['federado', 'Acceso federado'], ['auditoria', 'Auditoría']];
  const head = `<div class="tabs" role="tablist" aria-label="Secciones de administración">${tabs.map(([k, v]) => `<button role="tab" aria-selected="${tab === k}" class="${tab === k ? 'on' : ''}" data-t="${k}">${v}</button>`).join('')}</div>`;
  let body = '';
  const data = {};
  if (tab === 'resumen') data.s = await api('GET', '/api/admin/stats');
  if (tab === 'grupos') data.g = await api('GET', '/api/admin/groups');
  if (tab === 'usuarios') data.u = await api('GET', '/api/admin/users');
  if (tab === 'ajustes') data.set = await api('GET', '/api/admin/settings');
  if (tab === 'auditoria') data.a = await api('GET', '/api/admin/audit');
  if (tab === 'federado') [data.p, data.set] = await Promise.all([api('GET', '/api/admin/providers'), api('GET', '/api/admin/settings')]);

  if (tab === 'resumen') body = `<div class="stats">${[['Usuarios', data.s.users], ['Grupos', data.s.groups], ['Gastos', data.s.expenses], ['Claves de acceso', data.s.passkeys], ['Tokens MCP', data.s.tokens]].map(([k, v]) => `<div class="stat"><span class="muted small">${k}</span><b>${v}</b></div>`).join('')}</div>
    <div class="card muted small">Aquí ves <b>todos los grupos</b> de la instalación, aunque no participes. En «Grupos» y «Perfil» (modo usuario) solo ves los tuyos, y la conexión MCP solo accede al modo usuario.</div>`;
  if (tab === 'grupos') body = `<div class="card">${data.g.map((g) => `<div class="item" data-g="${g.id}"><div class="cat">👥</div><div class="grow"><b>${esc(g.name)}</b> ${g.archived ? '<span class="chip gray">archivado</span>' : ''}<div class="muted small">de ${esc(g.owner_name || '—')} · ${g.members} miembros · ${g.expenses} gastos · ${esc(g.created_at.slice(0, 10))}</div></div><span class="amount">${money(g.total_spent, g.currency)}</span></div>`).join('') || '<div class="empty">No hay grupos.</div>'}</div>`;
  if (tab === 'usuarios') body = `<div class="card">${data.u.map((u) => `<div class="item" data-u="${u.id}"><div class="grow"><b>${esc(u.display_name)}</b> <span class="muted">@${esc(u.username)}</span> ${u.role === 'admin' ? '<span class="chip">admin</span>' : ''} ${u.disabled ? '<span class="chip red">desactivado</span>' : ''}
    <div class="muted small">${esc(u.email || 'sin email')} · ${u.groups} grupos · ${u.passkeys} claves · ${u.has_password ? 'contraseña' : 'solo federado'}</div></div><span class="muted">⋯</span></div>`).join('')}</div>`;
  if (tab === 'ajustes') { const s = data.set; body = `<form id="sf" class="card"><label>Nombre de la aplicación</label><input name="app_name" value="${esc(s.app_name)}" maxlength="40">
    <label class="inline"><input type="checkbox" name="registration_enabled" ${s.registration_enabled ? 'checked' : ''}> Permitir que cualquiera se registre</label>
    <label class="inline"><input type="checkbox" name="password_login_enabled" ${s.password_login_enabled ? 'checked' : ''}> Permitir acceso con usuario y contraseña</label>
    <label class="inline"><input type="checkbox" name="push_enabled" ${s.push_enabled ? 'checked' : ''}> Permitir avisos push</label>
    <h3 style="margin-top:14px">Avisos disponibles para los usuarios</h3><p class="muted small">Los marcados como «opcional» están desactivados por defecto: solo se envían y se muestran en las preferencias de los usuarios si los habilitas aquí.</p>
    ${s.notifications.map((n) => `<label class="inline"><input type="checkbox" data-nt="${n.type}" ${n.enabled ? 'checked' : ''}> ${esc(n.label)} ${n.gated ? '<span class="chip gray">opcional</span>' : ''}</label>`).join('')}<p></p><button class="block">Guardar ajustes</button></form>`; }
  if (tab === 'federado') body = `<div class="card muted small">Proveedores OpenID Connect (Authentik, Keycloak, Google, Microsoft, Pocket ID…). La URL de retorno es <code>${esc(location.origin)}/auth/oidc/&lt;identificador&gt;/callback</code>.</div>
    ${data.p.map((p) => `<div class="card item" data-p="${p.id}"><div class="grow"><b>${esc(p.name)}</b> ${p.enabled ? '' : '<span class="chip gray">desactivado</span>'}<div class="muted small">${esc(p.issuer)}</div></div><span class="muted">⋯</span></div>`).join('')}
    <button class="block" id="addp">➕ Añadir proveedor</button>`;

  if (tab === 'auditoria') body = `<div class="card"><p class="muted small">Últimos 200 eventos de seguridad y administración (se conservan 180 días).</p><div style="overflow:auto" tabindex="0" role="region" aria-label="Tabla de auditoría (desplazable)"><table><caption class="sr-only">Registro de auditoría</caption><tr><th>Fecha (UTC)</th><th>Usuario</th><th>Acción</th><th>Detalle</th><th>IP</th></tr>${data.a.map((x) => `<tr><td>${esc(x.at)}</td><td>${esc(x.actor || '—')}</td><td>${esc(x.action)}</td><td>${esc(x.detail)}</td><td>${esc(x.ip || '')}</td></tr>`).join('')}</table></div></div>`;
  shell('Administración', head + body, { admin: true });
  $$('[data-t]').forEach((b) => (b.onclick = () => { tab = b.dataset.t; route(); }));

  $$('[data-g]').forEach((el) => (el.onclick = guard(async () => {
    const g = await api('GET', `/api/admin/groups/${el.dataset.g}`); const cur = g.currency;
    modal(g.name, `<p class="muted small">Vista de solo lectura (administración).</p><div class="stats"><div class="stat"><span class="muted small">Gastado</span><b>${money(g.total_spent, cur)}</b></div><div class="stat"><span class="muted small">Fondo</span><b>${money(g.pool.balance, cur)}</b></div></div>
      <h3>Miembros</h3>${g.members.map((m) => `<div class="row sb" style="padding:4px 0"><span>${esc(m.name)}${m.user_id ? '' : ' <span class="chip gray">sin cuenta</span>'}</span>${signed(m.net, cur)}</div>`).join('')}
      <h3 style="margin-top:12px">Últimos gastos</h3>${g.expenses.slice(0, 30).map((e) => `<div class="row sb" style="padding:4px 0"><span>${CAT_ICON[e.category] || ''} ${esc(e.description)} <span class="muted small">${fdate(e.date)}</span></span><span class="amount">${money(e.amount, cur)}</span></div>`).join('') || '<p class="muted">Sin gastos</p>'}
      <p></p><button class="danger block" id="gd">Eliminar grupo</button>`, (b, close) => {
      $('#gd', b).onclick = guard(async () => { if (await confirmBox(`¿Eliminar «${g.name}» con todos sus datos? No se puede deshacer.`)) { await api('DELETE', `/api/admin/groups/${g.id}`); close(); route(); } });
    });
  })));
  $$('[data-u]').forEach((el) => (el.onclick = () => { const u = data.u.find((x) => x.id === Number(el.dataset.u)); const self = u.id === state.user.id;
    modal(u.display_name, `<form><label class="inline"><input type="checkbox" name="admin" ${u.role === 'admin' ? 'checked' : ''} ${self ? 'disabled' : ''}> Administrador</label>
      <label class="inline"><input type="checkbox" name="disabled" ${u.disabled ? 'checked' : ''} ${self ? 'disabled' : ''}> Cuenta desactivada</label><label>Nueva contraseña (opcional)</label><input type="password" name="password" minlength="10" autocomplete="new-password"><p></p><button class="block">Guardar</button></form>`, (b, close) => {
      $('form', b).onsubmit = guard(async (e) => { e.preventDefault(); const f = new FormData(e.target);
        await api('PATCH', `/api/admin/users/${u.id}`, { ...(self ? {} : { role: f.has('admin') ? 'admin' : 'user', disabled: f.has('disabled') }), ...(f.get('password') ? { password: f.get('password') } : {}) }); close(); route(); }); }); }));
  $('#sf')?.addEventListener('submit', guard(async (e) => { e.preventDefault(); const f = new FormData(e.target);
    await api('PUT', '/api/admin/settings', { app_name: f.get('app_name'), registration_enabled: f.has('registration_enabled'), password_login_enabled: f.has('password_login_enabled'), push_enabled: f.has('push_enabled'),
      notifications: $$('[data-nt]').map((c) => ({ type: c.dataset.nt, enabled: c.checked })) }); toast('Ajustes guardados'); route(); }));

  const provForm = (p) => modal(p ? `Editar ${p.name}` : 'Nuevo proveedor', `<form><label>Identificador (en la URL)</label><input name="slug" value="${esc(p?.slug || '')}" pattern="[a-z0-9-]{2,30}" required placeholder="authentik" ${p ? 'readonly' : ''}>
    <label>Nombre del botón</label><input name="name" value="${esc(p?.name || '')}" required><label>Emisor (Issuer URL)</label><input name="issuer" value="${esc(p?.issuer || '')}" required placeholder="https://auth.ejemplo.com/application/o/escote/">
    <label>Client ID</label><input name="client_id" value="${esc(p?.client_id || '')}" required><label>Client Secret ${p?.has_secret ? '(déjalo vacío para conservar)' : '(vacío si es cliente público con PKCE)'}</label><input name="client_secret" type="password" autocomplete="off">
    <label>Scopes</label><input name="scopes" value="${esc(p?.scopes || 'openid profile email')}">
    <label class="inline"><input type="checkbox" name="enabled" ${!p || p.enabled ? 'checked' : ''}> Activo</label>
    <label class="inline"><input type="checkbox" name="auto_register" ${!p || p.auto_register ? 'checked' : ''}> Crear cuenta automáticamente en el primer acceso</label>
    <label class="inline"><input type="checkbox" name="link_by_email" ${p?.link_by_email ? 'checked' : ''}> Vincular con cuenta existente por email verificado</label>
    <p class="muted small">URL de retorno: <code id="ru">${esc(location.origin)}/auth/oidc/${esc(p?.slug || '…')}/callback</code></p><button class="block">Guardar</button>
    ${p ? '<p></p><button type="button" class="danger block" id="dp">Eliminar proveedor</button>' : ''}</form>`, (b, close) => {
    $('[name=slug]', b).oninput = (e) => { $('#ru', b).textContent = `${location.origin}/auth/oidc/${e.target.value || '…'}/callback`; };
    $('form', b).onsubmit = guard(async (e) => { e.preventDefault(); const f = new FormData(e.target);
      const body = { slug: f.get('slug'), name: f.get('name'), issuer: f.get('issuer'), client_id: f.get('client_id'), client_secret: f.get('client_secret'), scopes: f.get('scopes'), enabled: f.has('enabled'), auto_register: f.has('auto_register'), link_by_email: f.has('link_by_email') };
      await api(p ? 'PUT' : 'POST', p ? `/api/admin/providers/${p.id}` : '/api/admin/providers', body); close(); route(); });
    $('#dp', b)?.addEventListener('click', guard(async () => { if (await confirmBox('Los usuarios vinculados solo con este proveedor perderán el acceso. ¿Eliminar?')) { await api('DELETE', `/api/admin/providers/${p.id}`); close(); route(); } }));
  });
  $('#addp')?.addEventListener('click', () => provForm(null));
  $$('[data-p]').forEach((el) => (el.onclick = () => provForm(data.p.find((x) => x.id === Number(el.dataset.p)))));
}
