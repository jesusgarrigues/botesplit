import { phoneField, phoneStatus, channelPanel, bindChannels } from './channels.js';
import { $, $$, esc, state, api, toast, modal, confirmBox, guard, applyTheme, passkeysSupported, registerPasskey, enablePush, disablePush, pushActive, install, isStandalone, isIOS, avatar } from './ui.js';
import { counts, wipeLocal } from './store.js';
import { t, setLocale, getLocale, LOCALES, fmtDateTime } from './i18n.js';

export async function profileView({ shell, loading, route }) {
  loading();
  const [prefs, pks, tokens, sessions, apps, channels] = await Promise.all([api('GET', '/api/me/notifications'), passkeysSupported() ? api('GET', '/api/passkeys') : [], api('GET', '/api/tokens'), api('GET', '/api/me/sessions'), api('GET', '/api/apps'), api('GET', '/api/me/channels')]);
  const u = state.user; const push = await pushActive();
  const mcpUrl = `${location.origin}/mcp`;
  shell(t('Your profile'), `
    <div class="card"><div class="row">${avatar(u.display_name, u.color)}<div class="grow"><b>${esc(u.display_name)}</b><div class="muted small">@${esc(u.username)}${u.role === 'admin' ? ` · <span class="chip">${esc(t('administrator'))}</span>` : ''}</div></div></div>
      <form id="pf"><label>${esc(t('Display name'))}</label><input name="display_name" value="${esc(u.display_name)}" required maxlength="60">
      <label>${esc(t('Email'))}</label><input name="email" type="email" value="${esc(u.email || '')}" autocomplete="email">
      ${u.has_password ? `<div id="confirm-email" hidden><label>${esc(t('Current password'))}<input type="password" name="current" autocomplete="current-password" maxlength="128" disabled></label></div>` : ''}
      ${phoneField(u.phone)}
      ${phoneStatus()}
      <label>${esc(t('Language'))}</label><select name="locale_pref"><option value="auto">${esc(t('Automatic (device language)'))}</option>${LOCALES.map((l) => `<option value="${l.code}">${esc(l.name)}</option>`).join('')}</select>
      <div class="row"><div class="grow"><label>${esc(t('Default currency'))}</label><input name="currency" value="${esc(u.currency)}" maxlength="3" style="text-transform:uppercase"></div>
      <div class="grow"><label>${esc(t('Theme'))}</label><select name="theme"><option value="auto">${esc(t('Automatic'))}</option><option value="light">${esc(t('Light'))}</option><option value="dark">${esc(t('Dark'))}</option></select></div>
      <div><label>${esc(t('Colour'))}</label><input type="color" name="color" value="${esc(u.color)}" style="width:56px"></div></div><p></p><button class="block">${esc(t('Save profile'))}</button></form></div>

    <div class="card"><h3>${esc(t('Alerts'))}</h3>${prefs.length ? `<table><tr><th></th><th class="right">${esc(t('In the app'))}</th><th class="right">${esc(t('Push'))}</th></tr>${prefs.map((p) => `<tr><td>${esc(t(p.label))}</td>
      <td class="right"><input type="checkbox" aria-label="${esc(t('{alert}: in the app', { alert: t(p.label) }))}" data-n="${p.type}" data-ch="inapp" ${p.inapp ? 'checked' : ''}></td><td class="right"><input type="checkbox" aria-label="${esc(t('{alert}: push', { alert: t(p.label) }))}" data-n="${p.type}" data-ch="push" ${p.push ? 'checked' : ''}></td></tr>`).join('')}</table>` : `<p class="muted">${esc(t('The administrator has not enabled any alerts.'))}</p>`}
      <p class="muted small">${esc(t('Some alerts only appear here if the administrator enables them.'))}</p>
      <button class="${push ? 'ghost' : ''} block" id="push">${esc(push ? `🔕 ${t('Turn off push alerts on this device')}` : `🔔 ${t('Turn on push alerts on this device')}`)}</button></div>

    ${channelPanel(channels)}
    <div class="card"><h3>${esc(t('Quick access (fingerprint / face)'))}</h3>
      ${passkeysSupported() ? `${pks.map((k) => `<div class="row sb" style="padding:6px 0"><span>🔐 ${esc(k.name)}<div class="muted small">${esc(k.created_at)}</div></span><button class="ghost sm" data-delpk="${esc(k.id)}">${esc(t('Remove'))}</button></div>`).join('') || `<p class="muted">${esc(t('You have not turned any on yet.'))}</p>`}
      <button class="block" id="addpk">➕ ${esc(t('Turn on for this device'))}</button>` : `<p class="muted">${esc(t('This browser does not support passkeys.'))}</p>`}</div>

    <div class="card"><h3>${esc(u.has_password ? t('Change password') : t('Create password'))}</h3><form id="pw">${u.has_password ? `<label>${esc(t('Current password'))}</label><input type="password" name="current" autocomplete="current-password" required>` : `<p class="muted small">${esc(t('You sign in with a federated provider; you can also add a password.'))}</p>`}
      <label>${esc(t('New password'))}</label><input type="password" name="password" minlength="10" autocomplete="new-password" required><p class="muted small">${esc(t('At least 10 characters. Changing it signs you out of your other sessions.'))}</p><button class="block ghost">${esc(t('Save password'))}</button></form></div>

    <div class="card"><h3>${esc(t('Assistant apps (ChatGPT, Claude, Grok…)'))}</h3>
      <p class="muted small">${esc(t('Add BoteSplit as a connector (MCP) in your assistant app with this address. It will ask you to sign in here and allow it. No API key and no password are shared. By default every change it proposes waits for your confirmation.'))}</p><pre>${esc(mcpUrl)}</pre>
      <div class="row"><button id="copy-mcp" class="ghost block">${esc(t('Copy address'))}</button></div>
      <details class="guide"><summary>ChatGPT</summary><p>${esc(t('On the web, open Settings → Apps. Enable developer mode in advanced settings if available. Create an app, paste the address and choose OAuth.'))}</p><a class="btn" href="https://chatgpt.com/#settings/Connectors" target="_blank" rel="noopener noreferrer">${esc(t('Open ChatGPT'))}</a></details>
      <details class="guide"><summary>Claude</summary><p>${esc(t('Open Settings → Connectors → Add custom connector. Paste the address and choose Connect.'))}</p><a class="btn" href="https://claude.ai/settings/connectors" target="_blank" rel="noopener noreferrer">${esc(t('Open Claude'))}</a></details>
      <p class="muted small">${esc(t('Availability depends on your plan and workspace. Approve access in BoteSplit.'))}</p>
      ${apps.length ? apps.map((a) => `<div class="row sb" style="padding:6px 0"><span>🤖 ${esc(a.name)}<div class="muted small">${esc(t('connected {date}', { date: fmtDateTime(a.created_at) }))}</div></span>
        <span class="row"><label class="inline small"><input type="checkbox" data-auto="${a.id}" ${a.auto_apply ? 'checked' : ''}> ${esc(t('Apply its changes without asking'))}</label><button class="ghost sm" data-app-del="${a.id}">${esc(t('Disconnect'))}</button></span></div>`).join('') : `<p class="muted">${esc(t('No apps connected yet.'))}</p>`}

      <details class="guide"><summary>${esc(t('Advanced · Personal tokens'))}</summary>
      ${tokens.map((k) => `<div class="row sb" style="padding:6px 0"><span>🔑 ${esc(k.name)} <span class="chip gray">${esc(k.scope === 'read_drafts' ? t('read + drafts') : t('read only'))}</span><div class="muted small">${esc(t('created {date}', { date: k.created_at }))} · ${esc(k.last_used ? t('used {date}', { date: k.last_used }) : t('never used'))}${k.expires_at ? ` · ${esc(t('expires {date}', { date: new Date(k.expires_at).toLocaleDateString() }))}` : ''}</div></span><button class="ghost sm" data-deltk="${k.id}">${esc(t('Revoke'))}</button></div>`).join('')}
      <button class="block ghost" id="newtk">➕ ${esc(t('Create access token'))}</button></details></div>

    <div class="card"><h3>${esc(t('Active sessions'))}</h3>${sessions.map((s) => `<div class="row sb" style="padding:6px 0"><span>${esc(s.current ? `📍 ${t('This session')}` : `💻 ${t('Another session')}`)}<div class="muted small">${esc(s.ua.slice(0, 60))} · ${esc(t('last seen {date}', { date: fmtDateTime(s.last_seen_at) }))}</div></span>${s.current ? '' : `<button class="ghost sm" data-delses="${s.id}">${esc(t('Sign out'))}</button>`}</div>`).join('')}</div>

    <div class="card"><h3>${esc(t('My data and privacy'))}</h3><p class="muted small">${esc(t('Download everything BoteSplit stores about you, or delete your account. Group expenses stay for the others, but your name becomes “Deleted user”.'))}</p>
      <div class="row"><a class="btn ghost grow" href="/api/me/export.zip" download="botesplit-my-data.zip">⬇️ ${esc(t('Download my data'))}</a><button class="danger" id="delacc">${esc(t('Delete account'))}</button></div></div>

    ${isStandalone() ? '' : `<div class="card"><h3>${esc(t('Install as an app'))}</h3>${install.prompt ? `<button class="block" id="inst">📲 ${esc(t('Install BoteSplit'))}</button>` : isIOS() ? `<p>${esc(t('On iPhone/iPad: tap Share, then “Add to Home Screen”. That lets you receive push alerts and use Face ID / Touch ID.'))}</p>` : `<p class="muted">${esc(t('On Android/Chrome: menu ⋮ → Install app.'))}</p>`}</div>`}
    <button class="ghost block" id="logout">${esc(t('Sign out'))}</button>`);

  bindChannels(channels, route);
  $('#copy-mcp').onclick = guard(async () => { await navigator.clipboard.writeText(mcpUrl); toast(t('Copied')); });
  $('[name=theme]').value = u.theme; $('[name=locale_pref]').value = u.locale_pref || 'auto';
  if (u.has_password) {
    const email = $('#pf [name=email]'), current = $('#confirm-email input');
    const changed = () => {
      const same = email.value.trim() === (u.email || '');
      $('#confirm-email').hidden = current.disabled = same;
      current.required = !same;
      if (same) current.value = '';
    };
    email.addEventListener('input', changed);
    email.addEventListener('change', changed);
    changed();
  }
  $('#pf').onsubmit = guard(async (e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); f.currency = f.currency.toUpperCase();
    await setLocale(f.locale_pref); f.locale = getLocale();
    state.user = { ...u, ...(await api('PATCH', '/api/me', f)) }; applyTheme(); toast(t('Profile saved')); route(); });
  $$('[data-n]').forEach((c) => (c.onchange = guard(async () => {
    const out = prefs.map((p) => ({ type: p.type, inapp: $(`[data-n="${p.type}"][data-ch=inapp]`).checked, push: $(`[data-n="${p.type}"][data-ch=push]`).checked }));
    await api('PUT', '/api/me/notifications', out); toast(t('Preferences saved'));
  })));
  $('#push').onclick = guard(async () => { if (push) await disablePush(); else await enablePush(); route(); });
  $('#addpk')?.addEventListener('click', guard(async () => { await registerPasskey(navigator.platform || t('This device')); toast(t('Quick access turned on')); route(); }));
  $$('[data-delpk]').forEach((b) => (b.onclick = guard(async () => { if (await confirmBox(t('Remove this passkey?'))) { await api('DELETE', `/api/passkeys/${encodeURIComponent(b.dataset.delpk)}`); route(); } })));
  $('#pw').onsubmit = guard(async (e) => { e.preventDefault(); await api('POST', '/api/me/password', Object.fromEntries(new FormData(e.target))); toast(t('Password saved')); route(); });
  $('#inst')?.addEventListener('click', () => install.prompt.prompt());
  $('#logout').onclick = guard(async () => {
    const c = await counts(); if (c.pending + c.attention && !(await confirmBox(t('You have changes that have not synced. If you sign out now they will be lost. Sign out anyway?')))) return;
    await api('POST', '/api/logout'); await wipeLocal(); state.user = null; location.hash = '#/login'; route(); });
  $$('[data-delses]').forEach((b) => (b.onclick = guard(async () => { await api('DELETE', `/api/me/sessions/${b.dataset.delses}`); route(); })));
  $('#delacc').onclick = () => modal(t('Delete account'), `<form><p class="neg"><b>${esc(t('This cannot be undone.'))}</b></p><label>${esc(t('Type your username ({username}) to confirm', { username: u.username }))}</label><input name="confirm" required autocomplete="off">${u.has_password ? `<label>${esc(t('Password'))}</label><input type="password" name="password" autocomplete="current-password" required>` : ''}<p></p><button class="danger block">${esc(t('Delete my account permanently'))}</button></form>`, (b, close) => {
    $('form', b).onsubmit = guard(async (e) => { e.preventDefault(); await api('DELETE', '/api/me', Object.fromEntries(new FormData(e.target))); close(); await wipeLocal(); state.user = null; location.hash = '#/login'; route(); }); });
  $$('[data-auto]').forEach((c) => (c.onchange = guard(async () => { await api('PATCH', `/api/apps/${c.dataset.auto}`, { auto_apply: c.checked }); toast(t('Saved')); })));
  $$('[data-app-del]').forEach((b) => (b.onclick = guard(async () => { if (await confirmBox(t('Disconnect this app? It will stop working until you connect it again.'))) { await api('DELETE', `/api/apps/${b.dataset.appDel}`); route(); } })));
  $$('[data-deltk]').forEach((b) => (b.onclick = guard(async () => { if (await confirmBox(t('Revoke this token? Connections using it will stop working.'))) { await api('DELETE', `/api/tokens/${b.dataset.deltk}`); route(); } })));
  $('#newtk').onclick = () => modal(t('New MCP token'), `<form><label>${esc(t('Name (where will you use it?)'))}</label><input name="name" value="Claude" maxlength="60" required><label>${esc(t('Access'))}</label><select name="scope"><option value="read">${esc(t('Read only (recommended)'))}</option><option value="read_drafts">${esc(t('Read + propose expense drafts'))}</option></select>
    <label>${esc(t('Expires in'))}</label><select name="days"><option value="30">${esc(t('30 days'))}</option><option value="90" selected>${esc(t('90 days'))}</option><option value="365">${esc(t('1 year'))}</option></select><p></p><button class="block">${esc(t('Create'))}</button></form>`, (b, close) => {
    $('form', b).onsubmit = guard(async (e) => { e.preventDefault(); const f = new FormData(e.target); const r = await api('POST', '/api/tokens', { name: f.get('name'), days: Number(f.get('days')), scope: f.get('scope') }); close();
      modal(t('Save your token'), `<p class="warn"><b>${esc(t('It is only shown now.'))}</b> ${esc(t('Copy it and keep it safe. It expires in {days} days.', { days: r.expires_in_days }))}</p><pre id="tk">${esc(r.token)}</pre><button class="block" id="cp">${esc(t('Copy token'))}</button>
        <h3 style="margin-top:14px">Claude Code</h3><pre>claude mcp add --transport http botesplit ${esc(r.mcp_url)} --header "Authorization: Bearer ${esc(r.token)}"</pre>
        <h3>${esc(t('Other clients (JSON)'))}</h3><pre>{"mcpServers":{"botesplit":{"type":"http","url":"${esc(r.mcp_url)}","headers":{"Authorization":"Bearer ${esc(r.token)}"}}}}</pre>`, (bb) => {
        $('#cp', bb).onclick = guard(async () => { await navigator.clipboard.writeText(r.token); toast(t('Copied')); }); });
      route(); });
  });
}
