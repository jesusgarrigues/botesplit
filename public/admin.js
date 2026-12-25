import { $, $$, esc, state, api, money, signed, toast, modal, confirmBox, guard, CAT_ICON } from './ui.js';
import { t, fmtDate, countryName, fmtDateTime } from './i18n.js';
import { COUNTRIES } from '/shared/countries.js';
import { methodLabel } from './views/group.js';

let tab = 'overview';
export async function adminView({ shell, loading, route }) {
  loading();
  const tabs = [['overview', t('Overview')], ['groups', t('Groups')], ['users', t('Users')], ['settings', t('Settings')], ['payments', t('Payment methods')], ['receipts', t('Receipts & AI')], ['federated', t('Federated sign-in')], ['audit', t('Audit')]];
  const head = `<div class="tabs" role="tablist" aria-label="${esc(t('Administration sections'))}">${tabs.map(([k, v]) => `<button role="tab" aria-selected="${tab === k}" class="${tab === k ? 'on' : ''}" data-t="${k}">${esc(v)}</button>`).join('')}</div>`;
  let body = ''; const data = {};
  if (tab === 'overview') data.s = await api('GET', '/api/admin/stats');
  if (tab === 'groups') data.g = await api('GET', '/api/admin/groups');
  if (tab === 'users') data.u = await api('GET', '/api/admin/users');
  if (tab === 'settings') [data.set, data.mail, data.wa] = await Promise.all([api('GET', '/api/admin/settings'), api('GET', '/api/admin/mail'), api('GET', '/api/admin/whatsapp')]);
  if (tab === 'payments') data.pm = await api('GET', '/api/admin/payment-methods');
  if (tab === 'receipts') [data.ai, data.ocr] = await Promise.all([api('GET', '/api/admin/ai'), api('GET', '/api/ocr/languages')]);
  if (tab === 'audit') data.a = await api('GET', '/api/admin/audit');
  if (tab === 'federated') data.p = await api('GET', '/api/admin/providers');

  if (tab === 'overview') body = `<div class="stats">${[[t('Users'), data.s.users], [t('Groups'), data.s.groups], [t('Expenses'), data.s.expenses], [t('Passkeys'), data.s.passkeys], [t('MCP tokens'), data.s.tokens]].map(([k, v]) => `<div class="stat"><span class="muted small">${esc(k)}</span><b>${v}</b></div>`).join('')}</div>
    <div class="card muted small">${esc(t('Here you see all groups of this installation, even if you are not in them. In “Groups” and “Profile” (user mode) you only see yours, and the MCP connection only reaches user mode.'))}</div>`;
  if (tab === 'groups') body = `<div class="card">${data.g.map((g) => `<button class="item" data-g="${g.id}"><span class="cat" aria-hidden="true">👥</span><span class="grow"><b>${esc(g.name)}</b> ${g.archived ? `<span class="chip gray">${esc(t('archived'))}</span>` : ''}<span class="muted small" style="display:block">${esc(t('by {owner} · {members} members · {expenses} expenses · {date}', { owner: g.owner_name || '—', members: g.members, expenses: g.expenses, date: g.created_at.slice(0, 10) }))}</span></span><span class="amount">${money(g.total_spent, g.currency)}</span></button>`).join('') || `<div class="empty">${esc(t('There are no groups.'))}</div>`}</div>`;
  if (tab === 'users') body = `<div class="card">${data.u.map((u) => `<button class="item" data-u="${u.id}"><span class="grow"><b>${esc(u.display_name)}</b> <span class="muted">@${esc(u.username)}</span> ${u.role === 'admin' ? `<span class="chip">admin</span>` : ''} ${u.disabled ? `<span class="chip red">${esc(t('disabled'))}</span>` : ''}
    <span class="muted small" style="display:block">${esc(u.email || t('no email'))} · ${esc(t('{groups} groups · {passkeys} passkeys · {auth}', { groups: u.groups, passkeys: u.passkeys, auth: u.has_password ? t('password') : t('federated only') }))}</span></span><span class="muted" aria-hidden="true">⋯</span></button>`).join('')}</div>`;
  if (tab === 'settings') { const s = data.set; body = `<form id="sf" class="card"><label>${esc(t('Application name'))}</label><input name="app_name" value="${esc(s.app_name)}" maxlength="40">
    <label class="inline"><input type="checkbox" name="registration_enabled" ${s.registration_enabled ? 'checked' : ''}> ${esc(t('Allow anyone to register'))}</label>
    <label class="inline"><input type="checkbox" name="password_login_enabled" ${s.password_login_enabled ? 'checked' : ''}> ${esc(t('Allow username and password sign-in'))}</label>
    <label class="inline"><input type="checkbox" name="push_enabled" ${s.push_enabled ? 'checked' : ''}> ${esc(t('Allow push alerts'))}</label>
    <h3 style="margin-top:14px">${esc(t('Alerts available to users'))}</h3><p class="muted small">${esc(t('Those marked “optional” are off by default: they are only sent, and only shown in users’ preferences, if you enable them here.'))}</p>
    ${s.notifications.map((n) => `<label class="inline"><input type="checkbox" data-nt="${n.type}" ${n.enabled ? 'checked' : ''}> ${esc(t(n.label))} ${n.gated ? `<span class="chip gray">${esc(t('optional'))}</span>` : ''}</label>`).join('')}<p></p><button class="block">${esc(t('Save settings'))}</button></form>
    <form id="mf" class="card"><h3>${esc(t('Email'))}</h3><p class="muted small">${esc(t('Sends verification codes, password recovery and email alerts. With Resend, the sender’s domain must be verified there. With Gmail, use smtp.gmail.com, port 587 and an app password.'))}</p>
      ${data.mail.source === 'env' ? `<p class="warn small">${esc(t('Email is currently configured on the server. Saving here replaces it.'))}</p>` : ''}
      <label for="mtype">${esc(t('Provider type'))}</label><select id="mtype" name="type"><option value="smtp">SMTP (Gmail, Outlook…)</option><option value="resend" ${data.mail.source && data.mail.type === 'resend' ? 'selected' : ''}>Resend</option></select>
      <div id="msmtp"><label for="mhost">${esc(t('SMTP server'))}</label><input id="mhost" name="host" value="${esc(data.mail.host)}" maxlength="253" autocapitalize="none" placeholder="smtp.gmail.com">
        <label for="mport">${esc(t('Port'))}</label><select id="mport" name="port">${[587, 465, 2525].map((p) => `<option ${data.mail.port === p ? 'selected' : ''}>${p}</option>`).join('')}</select>
        <label for="muser">${esc(t('Username'))}</label><input id="muser" name="user" value="${esc(data.mail.user)}" maxlength="200" autocapitalize="none" autocomplete="off"></div>
      <label for="mfrom">${esc(t('Sender address'))}</label><input id="mfrom" name="from" value="${esc(data.mail.from)}" maxlength="200" required placeholder="BoteSplit <botesplit@example.com>">
      <label for="mkey">${esc(t('API key or password'))} ${data.mail.source === 'admin' ? `(${esc(t('leave empty to keep the current one'))})` : ''}</label><input id="mkey" name="api_key" type="password" autocomplete="off" maxlength="500" ${data.mail.source === 'admin' ? '' : 'required'}><p></p>
      <button class="block">${esc(t('Save'))}</button>
      ${data.mail.source ? `<p></p><button type="button" class="ghost block" id="mtest">${esc(t('Send a test email'))}</button>` : ''}
      ${data.mail.source === 'admin' ? `<p></p><button type="button" class="danger block" id="mdel">${esc(t('Remove'))}</button>` : ''}</form>
    <form id="waf" class="card"><h3>${esc(t('Confirm phones with WhatsApp'))}</h3><p class="muted small">${esc(t('People send a one-time code from their own WhatsApp to this number. It needs a WAHA server linked to it. WAHA is not official and WhatsApp may block numbers that use it.'))}</p>
      <label for="wanum">${esc(t('WhatsApp number'))}</label><input id="wanum" name="number" type="tel" value="${esc(data.wa.number)}" maxlength="24" pattern="[+][0-9 ]{7,22}" placeholder="+34 612 345 678" required><p></p>
      <button class="block">${esc(t('Save'))}</button>${data.wa.number ? `<p></p><button type="button" class="danger block" id="wadel">${esc(t('Remove'))}</button>` : ''}</form>`; }
  if (tab === 'payments') { const pm = data.pm; const custom = new Map(pm.custom.map((c) => [c.id, c.name])); const on = new Set(pm.enabled);
    body = `<div class="card"><h3>${esc(t('Installation country'))}</h3><p class="muted small">${esc(t('By default, payments can be recorded with cash, bank transfer and the apps used in this country. You can enable more or add your own.'))}</p>
      <select id="country" aria-label="${esc(t('Installation country'))}"><option value="">${esc(t('Not set (generic methods)'))}</option>${COUNTRIES.map((c) => ({ c, n: countryName(c) })).sort((a, b) => a.n.localeCompare(b.n)).map(({ c, n }) => `<option value="${c}" ${pm.country === c ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
      <label class="inline"><input type="checkbox" id="pmauto" ${pm.auto ? 'checked' : ''}> ${esc(t('Use the defaults of this country'))}</label></div>
      <div class="card"><h3>${esc(t('Methods users can choose'))}</h3><div id="pmlist">${pm.catalogue.map((m) => `<label class="inline"><input type="checkbox" data-pm="${esc(m.id)}" ${on.has(m.id) ? 'checked' : ''} ${pm.auto ? 'disabled' : ''}> ${esc(methodLabel(m.id))}${m.countries.length ? ` <span class="muted small">${esc(m.countries.slice(0, 6).map(countryName).join(', '))}${m.countries.length > 6 ? '…' : ''}</span>` : ''}</label>`).join('')}
      ${[...custom].map(([id, name]) => `<label class="inline"><input type="checkbox" data-pm="${esc(id)}" ${on.has(id) ? 'checked' : ''} ${pm.auto ? 'disabled' : ''}> ${esc(name)} <span class="chip gray">${esc(t('custom'))}</span> <button type="button" class="sm ghost" data-rmc="${esc(id)}">${esc(t('Remove'))}</button></label>`).join('')}</div>
        <div class="row" style="margin-top:10px"><input id="newm" maxlength="40" placeholder="${esc(t('Add a custom method…'))}" aria-label="${esc(t('Custom method name'))}"><button class="ghost" id="addm" type="button">${esc(t('Add'))}</button></div></div>
      <button class="block" id="savepm">${esc(t('Save payment methods'))}</button>`; }
  if (tab === 'receipts') { const a = data.ai;
    body = `<div class="card"><h3>${esc(t('Reading receipts'))}</h3><p class="muted small">${esc(t('Users can read a receipt in three ways: (1) on their own device with the built-in reader (nothing leaves the device), (2) with an AI assistant connected over MCP, which creates a draft they confirm, and (3) optionally with an AI provider that you configure below.'))}</p>
      <p class="small">${esc(t('Built-in reader languages on this server:'))} <b>${esc(data.ocr.languages.join(', ') || '—')}</b></p><p class="muted small">${esc(t('To add more languages, put <code>xxx.traineddata.gz</code> files in <code>DATA_DIR/ocr/lang</code>.'))}</p></div>
      <form id="aif" class="card"><h3>${esc(t('AI provider (optional)'))}</h3><p class="warn small">${esc(t('When enabled, the receipt image is sent to this provider only when a user taps “Server AI”. Receipts can reveal where people were and what they bought: check the provider’s privacy terms.'))}</p>
        <label class="inline"><input type="checkbox" name="enabled" ${a.enabled ? 'checked' : ''}> ${esc(t('Enable reading receipts with AI'))}</label>
        <label>${esc(t('Provider type'))}</label><select name="type"><option value="anthropic" ${a.type === 'anthropic' ? 'selected' : ''}>Anthropic (Claude)</option><option value="openai" ${a.type === 'openai' ? 'selected' : ''}>${esc(t('OpenAI-compatible (OpenAI, Ollama, vLLM, LM Studio…)'))}</option></select>
        <label>${esc(t('Base URL (empty = official Anthropic)'))}</label><input name="base_url" value="${esc(a.base_url)}" placeholder="https://api.anthropic.com">
        <label>${esc(t('Model (must support images)'))}</label><input name="model" value="${esc(a.model)}" placeholder="claude-haiku-5-5">
        <label>${esc(t('API key'))} ${a.has_key ? `(${esc(t('leave empty to keep the current one'))})` : ''}</label><input name="api_key" type="password" autocomplete="off">
        <label class="inline"><input type="checkbox" name="allow_private" ${a.allow_private ? 'checked' : ''}> ${esc(t('Allow a provider on my private network (e.g. local Ollama)'))}</label><p></p><button class="block">${esc(t('Save'))}</button></form>`; }
  if (tab === 'audit') body = `<div class="card"><p class="muted small">${esc(t('Last 200 security and administration events (kept for 180 days).'))}</p><div style="overflow:auto" tabindex="0" role="region" aria-label="${esc(t('Audit table (scrollable)'))}"><table><caption class="sr-only">${esc(t('Audit log'))}</caption><tr><th>${esc(t('Date (UTC)'))}</th><th>${esc(t('User'))}</th><th>${esc(t('Action'))}</th><th>${esc(t('Detail'))}</th><th>IP</th></tr>${data.a.map((x) => `<tr><td>${esc(x.at)}</td><td>${esc(x.actor || '—')}</td><td>${esc(x.action)}</td><td>${esc(x.detail)}</td><td>${esc(x.ip || '')}</td></tr>`).join('')}</table></div></div>`;
  if (tab === 'federated') body = `<div class="card muted small">${esc(t('OpenID Connect providers (Authentik, Keycloak, Google, Microsoft, Pocket ID…). The redirect URL is'))} <code>${esc(location.origin)}/auth/oidc/&lt;id&gt;/callback</code>.</div>
    ${data.p.map((p) => `<button class="card item" data-p="${p.id}" style="width:100%"><span class="grow"><b>${esc(p.name)}</b> ${p.enabled ? '' : `<span class="chip gray">${esc(t('disabled'))}</span>`}<span class="muted small" style="display:block">${esc(p.issuer)}</span></span><span class="muted" aria-hidden="true">⋯</span></button>`).join('')}
    <button class="block" id="addp">➕ ${esc(t('Add provider'))}</button>`;

  shell(t('Administration'), head + body, { admin: true });
  $$('[data-t]').forEach((b) => (b.onclick = () => { tab = b.dataset.t; route(); }));

  $$('[data-g]').forEach((el) => (el.onclick = guard(async () => {
    const g = await api('GET', `/api/admin/groups/${el.dataset.g}`); const cur = g.group.currency;
    modal(g.group.name, `<p class="muted small">${esc(t('Read-only view (administration).'))}</p><div class="stats"><div class="stat"><span class="muted small">${esc(t('Spent'))}</span><b>${money(g.totalSpent, cur)}</b></div><div class="stat"><span class="muted small">${esc(t('Fund'))}</span><b>${money(g.pool.balance, cur)}</b></div></div>
      <h3>${esc(t('Members'))}</h3>${g.members.map((m) => `<div class="row sb" style="padding:4px 0"><span>${esc(m.name)}${m.user_id ? '' : ` <span class="chip gray">${esc(t('no account'))}</span>`}</span>${signed(m.net, cur)}</div>`).join('')}
      <h3 style="margin-top:12px">${esc(t('Latest expenses'))}</h3>${g.expenses.slice(0, 30).map((e) => `<div class="row sb" style="padding:4px 0"><span>${CAT_ICON[e.category] || ''} ${esc(e.description)} <span class="muted small">${fmtDate(e.date)}</span></span><span class="amount">${money(e.amount, cur)}</span></div>`).join('') || `<p class="muted">${esc(t('No expenses'))}</p>`}
      <p></p><button class="danger block" id="gd">${esc(t('Delete group'))}</button>`, (b, close) => {
      $('#gd', b).onclick = guard(async () => { if (await confirmBox(t('Delete “{name}” with all its data? This cannot be undone.', { name: g.group.name }))) { await api('DELETE', `/api/admin/groups/${g.group.id}`); close(); route(); } });
    });
  })));
  $$('[data-u]').forEach((el) => (el.onclick = () => { const u = data.u.find((x) => x.id === Number(el.dataset.u)); const self = u.id === state.user.id;
    modal(u.display_name, `<form><label class="inline"><input type="checkbox" name="admin" ${u.role === 'admin' ? 'checked' : ''} ${self ? 'disabled' : ''}> ${esc(t('Administrator'))}</label>
      <label class="inline"><input type="checkbox" name="disabled" ${u.disabled ? 'checked' : ''} ${self ? 'disabled' : ''}> ${esc(t('Account disabled'))}</label><label>${esc(t('New password (optional)'))}</label><input type="password" name="password" minlength="10" autocomplete="new-password"><p></p><button class="block">${esc(t('Save'))}</button></form>`, (b, close) => {
      $('form', b).onsubmit = guard(async (e) => { e.preventDefault(); const f = new FormData(e.target);
        await api('PATCH', `/api/admin/users/${u.id}`, { ...(self ? {} : { role: f.has('admin') ? 'admin' : 'user', disabled: f.has('disabled') }), ...(f.get('password') ? { password: f.get('password') } : {}) }); close(); route(); }); }); }));
  $('#sf')?.addEventListener('submit', guard(async (e) => { e.preventDefault(); const f = new FormData(e.target);
    await api('PUT', '/api/admin/settings', { app_name: f.get('app_name'), registration_enabled: f.has('registration_enabled'), password_login_enabled: f.has('password_login_enabled'), push_enabled: f.has('push_enabled'),
      notifications: $$('[data-nt]').map((c) => ({ type: c.dataset.nt, enabled: c.checked })) }); toast(t('Settings saved')); route(); }));

  if ($('#mf')) {
    const sync = () => { const smtp = $('#mtype').value === 'smtp'; $('#msmtp').hidden = !smtp; for (const id of ['#mhost', '#muser']) $(id).required = smtp; };
    $('#mtype').onchange = sync; sync();
  }
  $('#mf')?.addEventListener('submit', guard(async (e) => { e.preventDefault(); const f = new FormData(e.target); const smtp = f.get('type') === 'smtp';
    await api('PUT', '/api/admin/mail', { type: f.get('type'), from: f.get('from'), ...(smtp ? { host: f.get('host'), port: Number(f.get('port')), user: f.get('user') } : {}), ...(f.get('api_key') ? { api_key: f.get('api_key') } : {}) }); state.config = null; toast(t('Settings saved')); route(); }));
  $('#mtest')?.addEventListener('click', guard(async () => { const r = await api('POST', '/api/admin/mail/test'); toast(t('Test email sent to {email}', { email: r.email })); }));
  $('#mdel')?.addEventListener('click', guard(async () => { if (await confirmBox(t('Remove') + ' · ' + t('Email') + '?')) { await api('DELETE', '/api/admin/mail'); state.config = null; route(); } }));

  $('#waf')?.addEventListener('submit', guard(async (e) => { e.preventDefault();
    const r = await api('PUT', '/api/admin/whatsapp', { number: e.target.number.value }); state.config = null; toast(t('Settings saved')); route();
    if (r.key) modal(t('Confirm phones with WhatsApp'), `<p>${t('Add this webhook in WAHA for the <code>message</code> event, with this HMAC key.')}</p><p class="warn"><b>${esc(t('It is only shown now.'))}</b></p>
      <pre>${esc(r.url)}</pre><pre>${esc(r.key)}</pre><p class="small"><a href="https://waha.devlike.pro/docs/how-to/events/" target="_blank" rel="noopener noreferrer">WAHA · Webhooks</a></p>`); }));
  $('#wadel')?.addEventListener('click', guard(async () => { if (await confirmBox(t('Remove') + ' · WhatsApp?')) { await api('DELETE', '/api/admin/whatsapp'); state.config = null; route(); } }));

  if (tab === 'payments') {
    let custom = [...data.pm.custom];
    $('#pmauto').onchange = (e) => { $$('[data-pm]').forEach((c) => { c.disabled = e.target.checked; }); };
    $('#addm').onclick = () => { const v = $('#newm').value.trim(); if (!v) return; custom.push({ name: v }); save(false, true); };
    $$('[data-rmc]').forEach((b) => (b.onclick = () => { custom = custom.filter((c) => c.id !== b.dataset.rmc); save(false, true); }));
    async function save(showToast = true, keepSel = false) {
      const auto = $('#pmauto').checked; const country = $('#country').value || null;
      const enabled = keepSel ? $$('[data-pm]').filter((c) => c.checked).map((c) => c.dataset.pm) : $$('[data-pm]').filter((c) => c.checked).map((c) => c.dataset.pm);
      await api('PUT', '/api/admin/payment-methods', { country, custom, ...(auto ? { auto: true } : { enabled }) });
      state.config = null; if (showToast) toast(t('Payment methods saved')); route();
    }
    $('#country').onchange = guard(() => { $('#pmauto').checked = true; return save(false); });
    $('#savepm').onclick = guard(() => save());
  }
  $('#aif')?.addEventListener('submit', guard(async (e) => { e.preventDefault(); const f = new FormData(e.target);
    await api('PUT', '/api/admin/ai', { enabled: f.has('enabled'), type: f.get('type'), base_url: f.get('base_url'), model: f.get('model'), ...(f.get('api_key') ? { api_key: f.get('api_key') } : {}), allow_private: f.has('allow_private') }); state.config = null; toast(t('Settings saved')); route(); }));

  const provForm = (p) => modal(p ? t('Edit {name}', { name: p.name }) : t('New provider'), `<form><label>${esc(t('Identifier (in the URL)'))}</label><input name="slug" value="${esc(p?.slug || '')}" pattern="[a-z0-9-]{2,30}" required placeholder="authentik" ${p ? 'readonly' : ''}>
    <label>${esc(t('Button label'))}</label><input name="name" value="${esc(p?.name || '')}" required><label>${esc(t('Issuer URL'))}</label><input name="issuer" value="${esc(p?.issuer || '')}" required placeholder="https://auth.example.com/application/o/botesplit/">
    <label>Client ID</label><input name="client_id" value="${esc(p?.client_id || '')}" required><label>Client Secret ${p?.has_secret ? `(${esc(t('leave empty to keep it'))})` : `(${esc(t('empty for a public client with PKCE'))})`}</label><input name="client_secret" type="password" autocomplete="off">
    <label>Scopes</label><input name="scopes" value="${esc(p?.scopes || 'openid profile email')}">
    <label class="inline"><input type="checkbox" name="enabled" ${!p || p.enabled ? 'checked' : ''}> ${esc(t('Active'))}</label>
    <label class="inline"><input type="checkbox" name="auto_register" ${!p || p.auto_register ? 'checked' : ''}> ${esc(t('Create an account automatically on first sign-in'))}</label>
    <label class="inline"><input type="checkbox" name="link_by_email" ${p?.link_by_email ? 'checked' : ''}> ${esc(t('Link to an existing account by verified email'))}</label>
    <p class="muted small">${esc(t('Redirect URL:'))} <code id="ru">${esc(location.origin)}/auth/oidc/${esc(p?.slug || '…')}/callback</code></p><button class="block">${esc(t('Save'))}</button>
    ${p ? `<p></p><button type="button" class="danger block" id="dp">${esc(t('Delete provider'))}</button>` : ''}</form>`, (b, close) => {
    $('[name=slug]', b).oninput = (e) => { $('#ru', b).textContent = `${location.origin}/auth/oidc/${e.target.value || '…'}/callback`; };
    $('form', b).onsubmit = guard(async (e) => { e.preventDefault(); const f = new FormData(e.target);
      const body = { slug: f.get('slug'), name: f.get('name'), issuer: f.get('issuer'), client_id: f.get('client_id'), client_secret: f.get('client_secret'), scopes: f.get('scopes'), enabled: f.has('enabled'), auto_register: f.has('auto_register'), link_by_email: f.has('link_by_email') };
      await api(p ? 'PUT' : 'POST', p ? `/api/admin/providers/${p.id}` : '/api/admin/providers', body); close(); route(); });
    $('#dp', b)?.addEventListener('click', guard(async () => { if (await confirmBox(t('Users linked only to this provider will lose access. Delete it?'))) { await api('DELETE', `/api/admin/providers/${p.id}`); close(); route(); } }));
  });
  $('#addp')?.addEventListener('click', () => provForm(null));
  $$('[data-p]').forEach((el) => (el.onclick = () => provForm(data.p.find((x) => x.id === Number(el.dataset.p)))));
  void fmtDateTime;
}
