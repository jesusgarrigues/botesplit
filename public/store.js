// Capa de datos: peticiones con caché local, estado de conexión y cola de cambios (outbox) con sincronización.
import { kv, outbox, wipeAll } from './idb.js';
import { computeShares, computeBalances, summarize, FinanceError } from '/shared/finance.js';

export const net = { online: navigator.onLine, listeners: new Set() };
export const state = { user: null, config: null, unread: 0 };
const emit = () => net.listeners.forEach((f) => f());
const syncedListeners = new Set(); export const onSynced = (f) => { syncedListeners.add(f); return () => syncedListeners.delete(f); };
export const onChange = (f) => { net.listeners.add(f); return () => net.listeners.delete(f); };

let probe;
function setOnline(v) {
  if (net.online === v) return; net.online = v; emit();
  if (!v && !probe) probe = setInterval(async () => { try { const r = await fetch('/healthz', { cache: 'no-store' }); if (r.ok) { clearInterval(probe); probe = null; setOnline(true); flush(); } } catch { /* sigue sin red */ } }, 8000);
}
addEventListener('online', () => { fetch('/healthz', { cache: 'no-store' }).then((r) => r.ok && (setOnline(true), flush())).catch(() => {}); });
addEventListener('offline', () => setOnline(false));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') flush(); });

export class OfflineError extends Error { constructor() { super('Sin conexión: esta acción necesita internet'); this.offline = true; } }

/** Petición JSON. Marca el estado de conexión según el resultado real de la red. */
export async function api(method, path, body) {
  let r;
  try {
    r = await fetch(path, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-requested-with': 'escote' }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch { setOnline(false); throw new OfflineError(); }
  setOnline(true);
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && state.user && !path.startsWith('/api/login')) { state.user = null; state.sessionExpired = true; emit(); location.hash = '#/login'; }
  if (!r.ok) { const e = new Error(j.error || `Error ${r.status}`); e.status = r.status; throw e; }
  return j;
}

/** Lectura con red primero y, si no hay red, copia local (`stale: true`). */
export async function cached(path, key = path) {
  const ck = `${state.user?.id ?? 0}:${key}`;
  try { const data = await api('GET', path); await kv.set(ck, { data, at: Date.now() }); return { data, stale: false }; }
  catch (e) { if (!e.offline) throw e; const c = await kv.get(ck); if (c) return { data: c.data, stale: true, at: c.at }; throw e; }
}

// ---------------- cola de cambios pendientes ----------------
const uuid = () => crypto.randomUUID();
export const pendingOps = async () => (await outbox.all()).filter((o) => o.user_id === state.user?.id);
export async function counts() { const a = await pendingOps(); return { pending: a.filter((o) => o.status === 'pending').length, attention: a.filter((o) => o.status !== 'pending').length }; }
const isLocal = (id) => typeof id === 'string' && id.startsWith('local:');

/**
 * Encola una operación del libro y, si hay red, la sincroniza al momento. Devuelve {queued, results}.
 * Colapsa operaciones sobre elementos aún no sincronizados (crear+editar → crear; crear+borrar → nada).
 */
export async function mutate(spec) {
  const all = await pendingOps(); const live = all.filter((o) => o.status === 'pending');
  const find = (pred) => live.find(pred);
  const base = { user_id: state.user.id, status: 'pending', created_at: Date.now() };
  const [kind] = spec.type.split('.');
  if (spec.type.endsWith('.update') || spec.type.endsWith('.delete')) {
    if (isLocal(spec.target_id)) { // el elemento solo existe en la cola local
      const cid = spec.target_id.slice(6); const create = find((o) => o.client_id === cid);
      if (create) { if (spec.type.endsWith('.delete')) await outbox.del(create.seq); else await outbox.put({ ...create, payload: spec.payload }); return afterQueue(); }
    } else {
      const prev = find((o) => o.type.startsWith(kind) && o.target_id === spec.target_id && o.type !== `${kind}.create`);
      if (prev) { // ya hay un cambio pendiente sobre el mismo elemento: se fusiona conservando la versión base original
        if (prev.type.endsWith('.delete')) { return afterQueue(); }
        await outbox.put(spec.type.endsWith('.delete') ? { ...prev, type: `${kind}.delete`, payload: undefined } : { ...prev, payload: spec.payload }); return afterQueue();
      }
    }
  }
  const client_id = uuid();
  await outbox.add({ client_id, ...base, ...spec });
  return afterQueue(client_id);
}
async function afterQueue(cid) {
  emit(); if (!net.online) { registerBackgroundSync(); return { state: 'queued' }; }
  await flush(); if (!cid) return { state: 'synced' };
  const o = (await outbox.all()).find((x) => x.client_id === cid);
  if (!o) return { state: 'synced' };
  if (o.status === 'failed') { await outbox.del(o.seq); emit(); throw new Error(o.error || 'El servidor rechazó el cambio'); } // online: el error se muestra en el formulario
  return { state: o.status === 'conflict' ? 'conflict' : 'queued' };
}

function registerBackgroundSync() { navigator.serviceWorker?.ready.then((r) => r.sync?.register('escote-sync')).catch(() => {}); }
navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data === 'flush') flush(); });

let flushing = null;
/** Envía las operaciones pendientes en orden. Idempotente: un corte a mitad no duplica nada. */
export function flush() {
  if (!state.user) return Promise.resolve();
  return (flushing ||= (async () => {
    let didSync = false;
    try {
      for (;;) {
        const batch = (await pendingOps()).filter((o) => o.status === 'pending').sort((a, b) => a.seq - b.seq).slice(0, 50);
        if (!batch.length) break;
        const ops = batch.map(({ client_id, type, group_id, target_id, base_version, payload }) => ({ client_id, type, group_id, target_id, base_version, payload }));
        let res;
        try { res = await api('POST', '/api/sync', { ops }); } catch (e) { if (e.offline || e.status >= 500 || e.status === 401) break; for (const o of batch) await outbox.put({ ...o, status: 'failed', error: e.message }); break; }
        didSync = true;
        for (const r of res.results) {
          const o = batch.find((x) => x.client_id === r.client_id); if (!o) continue;
          if (r.status === 'ok') await outbox.del(o.seq);
          else if (r.status === 'conflict') await outbox.put({ ...o, status: 'conflict', reason: r.reason, current: r.current });
          else await outbox.put({ ...o, status: 'failed', error: r.error });
        }
        emit();
      }
    } finally { flushing = null; emit(); if (didSync) syncedListeners.forEach((f) => f()); }
  })());
}

/** Resolución de conflictos y errores desde la interfaz. */
export const discardOp = async (o) => { await outbox.del(o.seq); emit(); };
// Un reintento tras conflicto/rechazo es una decisión nueva: lleva un client_id nuevo (el servidor memoriza el resultado del anterior).
export async function retryOp(o, patch = {}) { await outbox.put({ ...o, client_id: uuid(), status: 'pending', reason: undefined, current: undefined, error: undefined, ...patch }); emit(); return flush(); }

// ---------------- vista optimista: datos del servidor + cambios pendientes ----------------
export function overlay(data, ops, meId) {
  const d = { ...data, expenses: [...data.expenses], pool_moves: [...data.pool_moves], settlements: [...data.settlements] };
  for (const o of ops.filter((x) => x.status === 'pending' && (x.group_id === data.group.id || x.group_id === undefined))) {
    const lid = `local:${o.client_id}`;
    try {
      if (o.type === 'expense.create' || (o.type === 'expense.update' && d.expenses.some((e) => e.id === o.target_id))) {
        const p = o.payload; const shares = computeShares(p.split_type, p.amount, p.parts);
        const e = { ...p, shares, id: o.type === 'expense.create' ? lid : o.target_id, paid_by: p.from_pool ? null : p.paid_by, group_id: data.group.id, created_by: state.user.id, version: o.base_version ?? 0, _pending: true };
        if (o.type === 'expense.create') d.expenses.unshift(e); else d.expenses = d.expenses.map((x) => (x.id === o.target_id ? e : x));
      } else if (o.type === 'expense.delete') d.expenses = d.expenses.filter((e) => e.id !== o.target_id);
      else if (o.type === 'pool.create') d.pool_moves.unshift({ ...o.payload, id: lid, group_id: data.group.id, _pending: true });
      else if (o.type === 'pool.delete') d.pool_moves = d.pool_moves.filter((p) => p.id !== o.target_id);
      else if (o.type === 'settlement.create') d.settlements.unshift({ ...o.payload, id: lid, group_id: data.group.id, _pending: true });
      else if (o.type === 'settlement.delete') d.settlements = d.settlements.filter((s) => s.id !== o.target_id);
    } catch (e) { if (!(e instanceof FinanceError)) throw e; } // operación inválida con el estado actual: el servidor la rechazará al sincronizar
  }
  void meId; return { ...d, ...computeBalances(d), summary: summarize(d) };
}

/** Cierre de sesión: borra TODO lo guardado en el dispositivo (caché y cola). */
export async function wipeLocal() { await wipeAll(); }
export const saveMe = (u) => kv.set('me', u);
export const loadMe = () => kv.get('me');

/** Tras iniciar sesión: si es otra persona distinta a la que usó este dispositivo, se borran sus datos locales. */
export async function switchUser(u) { const prev = await loadMe(); if (prev && prev.id !== u.id) await wipeLocal(); await saveMe(u); }
