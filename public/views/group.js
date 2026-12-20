import { $, $$, esc, api, money, signed, parseMoney, fromCents, fdate, today, avatar, toast, modal, confirmBox, guard, CAT_ICON, CAT_NAME } from '../ui.js';
import { cached, mutate, pendingOps, overlay, discardOp, retryOp, net } from '../store.js';

let gTab = 'gastos';
const pendingChip = '<span class="chip gray" title="Se sincronizará cuando haya conexión">⏳ pendiente</span>';

export async function groupView(id, { shell, loading, setRefresh }) {
  loading();
  const { data, stale } = await cached(`/api/groups/${id}/data`);
  if (!stale) cached('/api/groups').catch(() => {}); // mantiene al día la lista guardada para uso sin conexión
  const ops = await pendingOps();
  const v = overlay(data, ops.filter((o) => o.group_id === data.group.id || o.group_id === undefined));
  const g = v.group; const cur = g.currency; const mem = Object.fromEntries(v.members.map((m) => [m.id, m]));
  const me = mem[data.me]; const isAdmin = ['owner', 'admin'].includes(data.my_role);
  const needReview = ops.filter((o) => o.status !== 'pending' && (o.group_id === g.id || v.expenses.some((e) => e.id === o.target_id))).length;
  const refresh = () => groupView(id, { shell, loading, setRefresh });
  setRefresh(refresh);
  const tabs = [['gastos', 'Gastos'], ['saldos', 'Saldos'], ...(g.pool_enabled ? [['fondo', 'Fondo']] : []), ['resumen', 'Resumen'], ['miembros', 'Miembros']];
  if (!tabs.find((t) => t[0] === gTab)) gTab = 'gastos';

  const mine = (e) => e.shares.find((s) => s.member_id === data.me);
  const expItem = (e) => `<button class="item" data-exp="${esc(e.id)}" aria-label="${esc(`${e.description}, ${money(e.amount, cur)}. Editar`)}"><span class="cat" aria-hidden="true">${CAT_ICON[e.category] || '🧾'}</span>
    <span class="grow"><b>${esc(e.description)}</b> ${e._pending ? pendingChip : ''}<span class="muted small" style="display:block">${fdate(e.date)} · ${e.from_pool ? '💰 Fondo común' : `pagó ${esc(mem[e.paid_by]?.name || '?')}`}</span></span>
    <span class="right"><span class="amount">${money(e.amount, cur)}</span>${mine(e) ? `<span class="muted small" style="display:block">tú: ${money(mine(e).share, cur)}</span>` : ''}</span></button>`;

  const tabHtml = {
    gastos: () => `<div class="row" style="margin-bottom:8px"><input id="q" type="search" aria-label="Buscar gastos" placeholder="Buscar gastos…" style="flex:2"><select id="cf" aria-label="Filtrar por categoría" style="flex:1"><option value="">Todas</option>${Object.entries(CAT_NAME).map(([k, vv]) => `<option value="${k}">${vv}</option>`).join('')}</select></div>
      <div class="card list" id="list">${v.expenses.length ? v.expenses.map(expItem).join('') : '<div class="empty">Todavía no hay gastos.<br>Pulsa «Gasto» para añadir el primero.</div>'}</div>`,
    saldos: () => `<div class="card"><h3>Saldos${ops.some((o) => o.status === 'pending') ? ' <span class="chip gray">estimados, con cambios pendientes</span>' : ''}</h3>${v.members.map((m) => `<div class="item static">${avatar(m.name, m.color)}<div class="grow"><b>${esc(m.name)}</b>${m.user_id ? '' : ' <span class="chip gray">sin cuenta</span>'}
        <div class="muted small">pagó ${money(m.paid, cur)} · consumió ${money(m.owed, cur)}${g.pool_enabled ? ` · fondo ${money(m.deposits - m.withdrawals, cur)}` : ''}</div></div>${signed(m.net, cur)}</div>`).join('')}</div>
      <div class="card"><h3>Cómo liquidar</h3>${v.suggestions.length ? v.suggestions.map((s, i) => `<div class="item static"><div class="grow"><b>${esc(s.from_name)}</b> → <b>${esc(s.to_name)}</b><div class="amount">${money(s.amount, cur)}</div></div>
        <button class="sm ghost" data-settle="${i}">Registrar pago</button></div>`).join('') : '<div class="empty">Todo está en paz ✔</div>'}</div>
      <div class="card"><h3>Pagos registrados</h3>${v.settlements.length ? v.settlements.map((s) => `<div class="item static"><div class="grow"><b>${esc(mem[s.from_member]?.name)}</b> pagó a <b>${esc(mem[s.to_member]?.name)}</b> ${s._pending ? pendingChip : ''}<div class="muted small">${fdate(s.date)}${s.note ? ` · ${esc(s.note)}` : ''}</div></div><span class="amount">${money(s.amount, cur)}</span><button class="icon" data-del-s="${esc(s.id)}" aria-label="Eliminar pago">🗑️</button></div>`).join('') : '<p class="muted">Aún no hay pagos.</p>'}</div>`,
    fondo: () => `<div class="stats"><div class="stat"><span class="muted small">Saldo del fondo</span><b class="${v.pool.balance < 0 ? 'neg' : ''}">${money(v.pool.balance, cur)}</b></div><div class="stat"><span class="muted small">Gastado del fondo</span><b>${money(v.pool.spent, cur)}</b></div></div>
      <div class="row" style="margin-bottom:12px"><button class="grow" id="dep">➕ Aportar</button><button class="ghost grow" id="wd">↩️ Retirar</button></div>
      <div class="card"><h3>Aportado por cada miembro</h3>${v.members.map((m) => `<div class="row sb" style="padding:6px 0"><span>${esc(m.name)}</span><span class="amount">${money(m.deposits - m.withdrawals, cur)}</span></div>`).join('')}</div>
      <div class="card"><h3>Movimientos</h3>${v.pool_moves.length ? v.pool_moves.map((p) => `<div class="item static"><div class="grow"><b>${esc(mem[p.member_id]?.name)}</b> ${p.kind === 'deposit' ? 'aportó' : 'retiró'} ${p._pending ? pendingChip : ''}<div class="muted small">${fdate(p.date)}${p.note ? ` · ${esc(p.note)}` : ''}</div></div>
        <span class="amount ${p.kind === 'deposit' ? 'pos' : 'neg'}">${p.kind === 'deposit' ? '+' : '−'}${money(p.amount, cur)}</span><button class="icon" data-del-p="${esc(p.id)}" aria-label="Eliminar movimiento">🗑️</button></div>`).join('') : '<p class="muted">Sin movimientos.</p>'}</div>`,
    resumen: () => { const bars = (rows, label) => { const max = Math.max(1, ...rows.map((r) => r.total)); return rows.length ? rows.map((r) => `<div style="margin:8px 0"><div class="row sb"><span>${label(r)}</span><span class="amount">${money(r.total, cur)}</span></div><div class="bar" aria-hidden="true"><i style="width:${(r.total / max) * 100}%"></i></div></div>`).join('') : '<span class="muted">Sin datos</span>'; };
      return `<div class="card"><h3>Por categoría</h3>${bars(v.summary.byCategory, (r) => `${CAT_ICON[r.category] || ''} ${CAT_NAME[r.category] || esc(r.category)}`)}</div><div class="card"><h3>Por mes</h3>${bars(v.summary.byMonth, (r) => esc(r.month))}</div>
        <div class="card"><h3>Quién ha pagado</h3>${bars(v.summary.byPayer, (r) => esc(r.name))}</div><div class="card"><h3>Quién ha consumido</h3>${bars(v.summary.byConsumer, (r) => esc(r.name))}</div>`; },
    miembros: () => `<div class="card">${v.members.map((m) => `<${isAdmin || m.id === data.me ? 'button' : 'div'} class="item ${isAdmin || m.id === data.me ? '' : 'static'}" ${isAdmin || m.id === data.me ? `data-mem="${m.id}"` : ''}>${avatar(m.name, m.color)}<span class="grow"><b>${esc(m.name)}</b>${m.id === data.me ? ' (tú)' : ''}
        <span class="muted small" style="display:block">${m.role === 'owner' ? 'Propietario' : m.role === 'admin' ? 'Administrador' : 'Miembro'}${m.user_id ? '' : ' · sin cuenta'}</span></span>${isAdmin || m.id === data.me ? '<span class="muted" aria-hidden="true">⋯</span>' : ''}</${isAdmin || m.id === data.me ? 'button' : 'div'}>`).join('')}</div>
      <div class="card"><h3>Invitar</h3><p class="muted small">Cualquiera con este enlace puede unirse (necesita una cuenta). Si lo rotas, el anterior deja de funcionar.</p><pre id="link" tabindex="0">${esc(location.origin)}/#/join/${esc(g.invite_code)}</pre>
        <div class="row"><button class="grow" id="share">Compartir enlace</button><button class="ghost" id="copy">Copiar</button></div>
        ${isAdmin ? '<p></p><div class="row"><button class="ghost grow" id="ghost">➕ Añadir participante sin cuenta</button><button class="ghost" id="rot" aria-label="Generar un enlace nuevo">🔄</button></div>' : ''}</div>
      ${isAdmin ? '<div class="card"><h3>Ajustes del grupo</h3><button class="ghost block" id="gset">Editar grupo</button></div>' : ''}`,
  };

  shell(g.name, `${stale ? '<div class="card warn" role="status">📴 Mostrando datos guardados en este dispositivo. Puede haber cambios de otras personas que aún no ves.</div>' : ''}
    ${needReview ? '<button class="block ghost" id="review" style="margin-bottom:12px;border-color:var(--warn);color:var(--warn)">⚠️ Hay cambios que necesitan tu revisión</button>' : ''}
    <div class="stats"><div class="stat"><span class="muted small">Tu saldo</span><b>${signed(me.net, cur)}</b></div><div class="stat"><span class="muted small">Total gastado</span><b>${money(v.totalSpent, cur)}</b></div></div>
    <div class="tabs" role="tablist" aria-label="Secciones del grupo">${tabs.map(([k, vv]) => `<button role="tab" id="tab-${k}" aria-selected="${gTab === k}" aria-controls="tab" tabindex="${gTab === k ? 0 : -1}" class="${gTab === k ? 'on' : ''}" data-tab="${k}">${vv}</button>`).join('')}</div>
    <div id="tab" role="tabpanel" aria-labelledby="tab-${gTab}">${tabHtml[gTab]()}</div>
    ${g.archived ? '' : '<button class="fab" id="add">➕ Gasto</button>'}`, { back: '#/' });

  $$('[data-tab]').forEach((b) => { b.onclick = () => { gTab = b.dataset.tab; refresh(); };
    b.onkeydown = (e) => { const i = tabs.findIndex((t) => t[0] === gTab); const n = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : null; if (n === null) return; gTab = tabs[(n + tabs.length) % tabs.length][0]; refresh().then?.(() => $(`#tab-${gTab}`)?.focus()); }; });
  $('#add')?.addEventListener('click', () => expenseModal(v, data.me, null, refresh));
  $('#review')?.addEventListener('click', () => reviewModal(refresh));
  const after = (r) => { toast(r.state === 'queued' ? 'Guardado en este dispositivo · se sincronizará al volver la conexión' : r.state === 'conflict' ? 'Hay un conflicto que revisar' : 'Guardado'); refresh(); };

  if (gTab === 'gastos') {
    const bind = () => $$('[data-exp]').forEach((el) => (el.onclick = () => expenseModal(v, data.me, v.expenses.find((e) => String(e.id) === el.dataset.exp), refresh)));
    const apply = () => { const q = $('#q').value.toLowerCase(); const c = $('#cf').value; const rows = v.expenses.filter((e) => (!q || e.description.toLowerCase().includes(q)) && (!c || e.category === c));
      $('#list').innerHTML = rows.map(expItem).join('') || '<div class="empty">Sin resultados</div>'; bind(); };
    $('#q').oninput = apply; $('#cf').onchange = apply; bind();
  }
  const numId = (x) => (/^\d+$/.test(x) ? Number(x) : x);
  if (gTab === 'saldos') {
    $$('[data-del-s]').forEach((b) => (b.onclick = guard(async () => { if (await confirmBox('¿Eliminar este pago?')) after(await mutate({ type: 'settlement.delete', target_id: numId(b.dataset.delS) })); })));
    $$('[data-settle]').forEach((b) => (b.onclick = guard(async () => {
      const s = v.suggestions[b.dataset.settle]; if (!(await confirmBox(`¿Registrar que ${s.from_name} paga ${money(s.amount, cur)} a ${s.to_name}?`))) return;
      const base = { group_id: g.id };
      if (s.from === 'pool') after(await mutate({ ...base, type: 'pool.create', payload: { member_id: s.to, kind: 'withdraw', amount: s.amount, date: today(), note: 'Reparto del fondo' } }));
      else if (s.to === 'pool') after(await mutate({ ...base, type: 'pool.create', payload: { member_id: s.from, kind: 'deposit', amount: s.amount, date: today(), note: 'Aportación' } }));
      else after(await mutate({ ...base, type: 'settlement.create', payload: { from_member: s.from, to_member: s.to, amount: s.amount, date: today(), note: '' } }));
    })));
  }
  if (gTab === 'fondo') {
    const poolForm = (kind) => modal(kind === 'deposit' ? 'Aportar al fondo' : 'Retirar del fondo', `<form><label>Miembro</label><select name="member_id">${v.members.map((m) => `<option value="${m.id}" ${m.id === data.me ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
      <label>Importe (${esc(cur)})</label><input name="amount" inputmode="decimal" required><label>Fecha</label><input type="date" name="date" value="${today()}" required><label>Nota</label><input name="note" maxlength="200"><p></p><button class="block">Guardar</button></form>`, (b, close) => {
      $('form', b).onsubmit = guard(async (e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
        const r = await mutate({ type: 'pool.create', group_id: g.id, payload: { kind, member_id: Number(f.member_id), amount: parseMoney(f.amount), date: f.date, note: f.note } }); close(); after(r); });
    });
    $('#dep').onclick = () => poolForm('deposit'); $('#wd').onclick = () => poolForm('withdraw');
    $$('[data-del-p]').forEach((b) => (b.onclick = guard(async () => { if (await confirmBox('¿Eliminar este movimiento?')) after(await mutate({ type: 'pool.delete', target_id: numId(b.dataset.delP) })); })));
  }
  if (gTab === 'miembros') {
    const link = `${location.origin}/#/join/${g.invite_code}`;
    $('#copy').onclick = guard(async () => { await navigator.clipboard.writeText(link); toast('Enlace copiado'); });
    $('#share').onclick = guard(async () => { if (navigator.share) await navigator.share({ title: g.name, text: `Únete a «${g.name}» en Escote`, url: link }); else { await navigator.clipboard.writeText(link); toast('Enlace copiado'); } });
    $('#ghost')?.addEventListener('click', () => modal('Participante sin cuenta', '<form><label>Nombre</label><input name="name" required maxlength="60"><p class="muted small">Podrá vincularse a su cuenta cuando se una con el enlace.</p><button class="block">Añadir</button></form>', (b, close) => {
      $('form', b).onsubmit = guard(async (e) => { e.preventDefault(); await api('POST', `/api/groups/${id}/members`, { name: new FormData(e.target).get('name') }); close(); refresh(); }); }));
    $('#rot')?.addEventListener('click', guard(async () => { if (await confirmBox('El enlace actual dejará de funcionar. ¿Generar uno nuevo?')) { await api('POST', `/api/groups/${id}/rotate-invite`); refresh(); } }));
    $$('[data-mem]').forEach((el) => (el.onclick = () => memberModal(v, data, mem[el.dataset.mem], refresh)));
    $('#gset')?.addEventListener('click', () => modal('Editar grupo', `<form><label>Nombre</label><input name="name" value="${esc(g.name)}" required><label>Descripción</label><input name="description" value="${esc(g.description)}">
      <label class="inline"><input type="checkbox" name="pool" ${g.pool_enabled ? 'checked' : ''}> Usar fondo común</label><label class="inline"><input type="checkbox" name="archived" ${g.archived ? 'checked' : ''}> Archivado (solo lectura)</label><p></p><button class="block">Guardar</button>
      ${data.my_role === 'owner' ? '<p></p><button type="button" class="danger block" id="gdel">Eliminar grupo</button>' : ''}</form>`, (b, close) => {
      $('form', b).onsubmit = guard(async (e) => { e.preventDefault(); const f = new FormData(e.target); await api('PATCH', `/api/groups/${id}`, { name: f.get('name'), description: f.get('description'), pool_enabled: f.has('pool'), archived: f.has('archived') }); close(); refresh(); });
      $('#gdel', b)?.addEventListener('click', guard(async () => { if (await confirmBox('Se borrarán todos los gastos y movimientos. ¿Eliminar el grupo definitivamente?')) { await api('DELETE', `/api/groups/${id}`); close(); location.hash = '#/'; } }));
    }));
  }
}

function memberModal(v, data, m, reload) {
  const isOwner = data.my_role === 'owner'; const isAdmin = ['owner', 'admin'].includes(data.my_role);
  modal(m.name, `<form><label>Nombre en el grupo</label><input name="name" value="${esc(m.name)}" maxlength="60">
    ${isOwner && m.role !== 'owner' && m.user_id ? `<label>Rol</label><select name="role"><option value="member" ${m.role === 'member' ? 'selected' : ''}>Miembro</option><option value="admin" ${m.role === 'admin' ? 'selected' : ''}>Administrador del grupo</option></select>` : ''}
    <p></p><button class="block">Guardar</button>${m.role !== 'owner' && (isAdmin || m.id === data.me) ? `<p></p><button type="button" class="danger block" id="rm">${m.id === data.me ? 'Salir del grupo' : 'Quitar del grupo'}</button>` : ''}</form>`, (b, close) => {
    $('form', b).onsubmit = guard(async (e) => { e.preventDefault(); const f = new FormData(e.target); await api('PATCH', `/api/groups/${v.group.id}/members/${m.id}`, { name: f.get('name'), ...(f.get('role') ? { role: f.get('role') } : {}) }); close(); reload(); });
    $('#rm', b)?.addEventListener('click', guard(async () => { if (await confirmBox(m.id === data.me ? '¿Salir del grupo?' : `¿Quitar a ${m.name}?`)) { await api('DELETE', `/api/groups/${v.group.id}/members/${m.id}`); close(); if (m.id === data.me) location.hash = '#/'; else reload(); } }));
  });
}

// ---------- gasto: alta / edición (funciona sin conexión) ----------
export function expenseModal(v, meId, e, reload) {
  const g = v.group; const cur = g.currency; const editing = !!e;
  const partsInit = new Map((e?.shares || []).map((s) => [s.member_id, s])); const type0 = e?.split_type || 'equal';
  const valOf = (m) => { const s = partsInit.get(m.id); if (!s) return ''; if (type0 === 'exact') return fromCents(s.share); return type0 === 'percent' ? ((s.share / e.amount) * 100).toFixed(2) : ''; };
  modal(editing ? 'Editar gasto' : 'Nuevo gasto', `<form id="ef" novalidate><p id="eerr" class="neg" role="alert"></p><label>Descripción</label><input name="description" required maxlength="120" value="${esc(e?.description || '')}" placeholder="Cena, gasolina, alquiler…">
    <div class="row"><div class="grow"><label>Importe (${esc(cur)})</label><input name="amount" inputmode="decimal" required value="${e ? fromCents(e.amount) : ''}"></div><div class="grow"><label>Fecha</label><input type="date" name="date" required value="${e?.date || today()}"></div></div>
    <label>Pagado por</label><select name="payer">${v.members.map((m) => `<option value="${m.id}" ${(e ? !e.from_pool && e.paid_by === m.id : m.id === meId) ? 'selected' : ''}>${esc(m.name)}${m.id === meId ? ' (tú)' : ''}</option>`).join('')}${g.pool_enabled ? `<option value="pool" ${e?.from_pool ? 'selected' : ''}>💰 Fondo común</option>` : ''}</select>
    <label>Categoría</label><select name="category">${Object.entries(CAT_NAME).map(([k, vv]) => `<option value="${k}" ${(e?.category || 'otros') === k ? 'selected' : ''}>${CAT_ICON[k]} ${vv}</option>`).join('')}</select>
    <label>Cómo se reparte</label><select name="split_type"><option value="equal">A partes iguales</option><option value="shares">Por partes (pesos)</option><option value="percent">Por porcentaje</option><option value="exact">Importes exactos</option></select>
    <fieldset class="parts" id="parts"><legend class="muted small">Participantes</legend>${v.members.map((m) => `<div class="row"><label class="inline grow" style="margin:0"><input type="checkbox" data-p="${m.id}" ${!e || partsInit.has(m.id) ? 'checked' : ''}> ${esc(m.name)}</label><input data-v="${m.id}" type="text" inputmode="decimal" aria-label="Valor de ${esc(m.name)}" value="${esc(valOf(m))}"><span class="muted small" data-calc="${m.id}"></span></div>`).join('')}</fieldset>
    <div id="hint" class="muted small" style="margin-top:4px" aria-live="polite"></div>
    <label>Notas</label><input name="notes" maxlength="500" value="${esc(e?.notes || '')}"><p></p>
    <div class="row"><button class="grow">${editing ? 'Guardar' : 'Añadir gasto'}</button>${editing ? '<button type="button" class="danger" id="del" aria-label="Eliminar gasto">🗑️</button>' : ''}</div>
    ${net.online ? '' : '<p class="muted small">📴 Sin conexión: se guardará en este dispositivo y se sincronizará solo.</p>'}</form>`, (b, close) => {
    const f = $('#ef', b); f.split_type.value = type0;
    const sync = () => {
      const t = f.split_type.value; let total = 0; try { total = parseMoney(f.amount.value || '0'); } catch { /* escribiendo */ }
      $$('[data-v]', b).forEach((i) => { i.style.display = t === 'equal' ? 'none' : ''; i.placeholder = t === 'shares' ? 'peso' : t === 'percent' ? '%' : '0,00'; i.disabled = !$(`[data-p="${i.dataset.v}"]`, b).checked; });
      const sel = $$('[data-p]', b).filter((c) => c.checked).map((c) => c.dataset.p);
      const vals = Object.fromEntries(sel.map((i) => [i, parseFloat(String($(`[data-v="${i}"]`, b).value).replace(',', '.')) || (t === 'shares' ? 1 : 0)]));
      $$('[data-calc]', b).forEach((s) => { s.textContent = ''; }); const hint = $('#hint', b); hint.textContent = ''; hint.className = 'muted small';
      if (t === 'equal' && sel.length && total) sel.forEach((i) => { $(`[data-calc="${i}"]`, b).textContent = money(total / sel.length, cur); });
      if (t === 'shares' && sel.length && total) { const s = sel.reduce((a, i) => a + vals[i], 0); sel.forEach((i) => { $(`[data-calc="${i}"]`, b).textContent = money((total * vals[i]) / s, cur); }); }
      if (t === 'percent') { const s = sel.reduce((a, i) => a + vals[i], 0); hint.textContent = `Suma: ${s.toFixed(2)}% (debe ser 100%)`; hint.className = `small ${Math.abs(s - 100) < 0.01 ? 'pos' : 'neg'}`; }
      if (t === 'exact') { const s = sel.reduce((a, i) => a + Math.round(vals[i] * 100), 0); hint.textContent = `Suma: ${money(s, cur)} de ${money(total, cur)}${s === total ? '' : ` · faltan ${money(total - s, cur)}`}`; hint.className = `small ${s === total ? 'pos' : 'neg'}`; }
    };
    f.addEventListener('input', sync); f.addEventListener('change', sync); sync();
    f.onsubmit = async (ev) => {
      ev.preventDefault(); $('#eerr', b).textContent = '';
      try {
        const t = f.split_type.value; if (!f.description.value.trim()) throw new Error('Pon una descripción');
        const parts = $$('[data-p]', b).filter((c) => c.checked).map((c) => { const raw = String($(`[data-v="${c.dataset.p}"]`, b).value).replace(',', '.').trim();
          return { member_id: Number(c.dataset.p), value: t === 'exact' ? Math.round(parseFloat(raw || '0') * 100) : t === 'equal' ? 1 : (parseFloat(raw) || (t === 'shares' ? 1 : 0)) }; });
        const payload = { description: f.description.value.trim(), amount: parseMoney(f.amount.value), date: f.date.value, category: f.category.value, notes: f.notes.value, split_type: t, parts, from_pool: f.payer.value === 'pool', paid_by: f.payer.value === 'pool' ? null : Number(f.payer.value) };
        const r = await mutate(editing ? { type: 'expense.update', group_id: g.id, target_id: e.id, base_version: typeof e.id === 'number' ? e.version : undefined, payload } : { type: 'expense.create', group_id: g.id, payload });
        close(); toast(r.state === 'queued' ? 'Guardado en este dispositivo · se sincronizará al volver la conexión' : r.state === 'conflict' ? 'Hay un conflicto que revisar' : 'Guardado'); reload();
      } catch (err) { $('#eerr', b).textContent = err.message; }
    };
    $('#del', b)?.addEventListener('click', guard(async () => { if (await confirmBox('¿Eliminar este gasto?')) { const r = await mutate({ type: 'expense.delete', group_id: g.id, target_id: e.id, base_version: typeof e.id === 'number' ? e.version : undefined }); close(); toast(r.state === 'queued' ? 'Se eliminará al volver la conexión' : 'Eliminado'); reload(); } }));
  });
}

// ---------- revisión de conflictos y errores de sincronización ----------
const LABEL = { 'expense.create': 'Nuevo gasto', 'expense.update': 'Cambio de gasto', 'expense.delete': 'Borrado de gasto', 'pool.create': 'Movimiento del fondo', 'pool.delete': 'Borrado de movimiento', 'settlement.create': 'Pago', 'settlement.delete': 'Borrado de pago' };
export async function reviewModal(reload) {
  const list = (await pendingOps()).filter((o) => o.status !== 'pending');
  if (!list.length) { toast('Nada que revisar'); return; }
  const why = (o) => (o.status === 'failed' ? `El servidor lo rechazó: ${o.error}` : o.reason === 'deleted' ? 'Alguien eliminó este gasto mientras tú lo editabas.' : `Alguien modificó este gasto mientras tanto (ahora: «${o.current?.description}», ${o.current ? (o.current.amount / 100).toFixed(2) : ''}).`);
  modal('Cambios por revisar', list.map((o) => `<div class="card" data-seq="${o.seq}"><b>${esc(LABEL[o.type] || o.type)}${o.payload?.description ? `: ${esc(o.payload.description)}` : ''}</b><p class="muted">${esc(why(o))}</p><div class="row" style="flex-wrap:wrap">
    ${o.status === 'conflict' && o.reason === 'modified' ? `<button class="ghost" data-act="keep">Quedarme con lo del servidor</button><button data-act="force">${o.type.endsWith('delete') ? 'Eliminar igualmente' : 'Aplicar mi cambio'}</button>` : ''}
    ${o.status === 'conflict' && o.reason === 'deleted' ? '<button class="ghost" data-act="keep">Descartar</button><button data-act="recreate">Crear como gasto nuevo</button>' : ''}
    ${o.status === 'failed' ? '<button class="ghost" data-act="keep">Descartar</button><button data-act="retry">Reintentar</button>' : ''}</div></div>`).join(''), (b, close) => {
    $$('[data-act]', b).forEach((btn) => (btn.onclick = guard(async () => {
      const o = list.find((x) => String(x.seq) === btn.closest('[data-seq]').dataset.seq); const a = btn.dataset.act;
      if (a === 'keep') await discardOp(o); else if (a === 'force') await retryOp(o, { base_version: o.current?.version }); else if (a === 'recreate') await retryOp(o, { type: 'expense.create', target_id: undefined, base_version: undefined }); else await retryOp(o);
      btn.closest('.card').remove(); if (!$('[data-seq]', b)) close(); reload(); })));
  });
}
