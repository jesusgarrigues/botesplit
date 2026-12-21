// Data layer: requests with a local cache, connection state, and a change queue (outbox) with sync.
import { kv, outbox, wipeAll } from './idb.js';
import { computeShares, computeBalances, summarize, FinanceError } from '/shared/finance.js';
import { t, getLocale } from './i18n.js';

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

export class OfflineError extends Error { constructor() { super(t('No connection: this action needs internet')); this.offline = true; } }

/** JSON request. Tracks the connection state from the real outcome of the network call. */
export async function api(method, path, body) {
  // Bound reads, including stalled response bodies, without cancelling writes.
  const controller = method === 'GET' ? new AbortController() : null;
  const timer = controller && setTimeout(() => controller.abort(), 12000);
  let r, j;
  try {
    r = await fetch(path, { signal: controller?.signal, method, credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-requested-with': 'botesplit', 'x-locale': getLocale() }, body: body === undefined ? undefined : JSON.stringify(body) });
    j = await r.json().catch(() => null);
    if (controller?.signal.aborted) throw new OfflineError();
  } catch { setOnline(false); throw new OfflineError(); }
  finally { if (timer) clearTimeout(timer); }
  setOnline(true);
  if (path === '/api/config' && r.ok && (typeof j?.first_run !== 'boolean' || !Array.isArray(j.providers))) {
    throw new Error(t('Internal error'));
  }
  j ??= {};
  if (r.status === 401 && state.user && !path.startsWith('/api/login')) { state.user = null; state.sessionExpired = true; emit(); location.hash = '#/login'; }
  if (!r.ok) { const e = new Error(j.error || `Error ${r.status}`); e.status = r.status; throw e; }
  return j;
}

/** Network-first read; with no network, the local copy (`stale: true`). */
export async function cached(path, key = path) {
  const ck = `${state.user?.id ?? 0}:${key}`;
  try {
    const data = await api('GET', path);
    const write = kv.set(ck, { data, at: Date.now() });
    // Safari can stall opening IndexedDB. Public configuration is already usable
    // online, so only its offline copy may be written in the background.
    if (path === '/api/config') write.catch(() => {});
    else await write;
    return { data, stale: false };
  }
  catch (e) { if (!e.offline) throw e; const c = await kv.get(ck); if (c) return { data: c.data, stale: true, at: c.at }; throw e; }
}

// ---------------- cola de cambios pendientes ----------------
const uuid = () => crypto.randomUUID();
export const pendingOps = async () => (await outbox.all()).filter((o) => o.user_id === state.user?.id);
export async function counts() { const a = await pendingOps(); return { pending: a.filter((o) => o.status === 'pending').length, attention: a.filter((o) => o.status !== 'pending').length }; }
const isLocal = (id) => typeof id === 'string' && id.startsWith('local:');

/**
 * Queues a ledger operation and, if online, syncs it right away. Returns { state }.
 * Merges operations on items not yet synced (create+edit → create; create+delete → nothing).
 */
export async function mutate(spec, receiptBlob = null) {
  if (receiptBlob) { const rid = uuid(); await kv.set(`blob:${rid}`, receiptBlob); spec = { ...spec, payload: { ...spec.payload, receipt_local: rid } }; } // the image is uploaded when the connection allows
  const all = await pendingOps(); const live = all.filter((o) => o.status === 'pending');
  const find = (pred) => live.find(pred);
  const base = { user_id: state.user.id, status: 'pending', created_at: Date.now() };
  const [kind] = spec.type.split('.');
  if (spec.type.endsWith('.update') || spec.type.endsWith('.delete')) {
    if (isLocal(spec.target_id)) { // the item only exists in the local queue
      const cid = spec.target_id.slice(6); const create = find((o) => o.client_id === cid);
      if (create) { if (spec.type.endsWith('.delete')) await outbox.del(create.seq); else await outbox.put({ ...create, payload: spec.payload }); return afterQueue(); }
    } else {
      const prev = find((o) => o.type.startsWith(kind) && o.target_id === spec.target_id && o.type !== `${kind}.create`);
      if (prev) { // there is already a pending change on the same item: merge it, keeping the original base version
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
  if (o.status === 'failed') { await outbox.del(o.seq); emit(); throw new Error(o.error || t('The server rejected the change')); } // online: the error is shown in the form
  return { state: o.status === 'conflict' ? 'conflict' : 'queued' };
}

function registerBackgroundSync() { navigator.serviceWorker?.ready.then((r) => r.sync?.register('botesplit-sync')).catch(() => {}); }
navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data === 'flush') flush(); });

/** Uploads a receipt image captured offline and swaps the local reference for the server's receipt id (idempotent: the local id is the client id). */
async function uploadPendingReceipt(o) {
  const local = o.payload?.receipt_local; if (!local) return;
  const blob = await kv.get(`blob:${local}`);
  if (!blob) { await outbox.put({ ...o, payload: { ...o.payload, receipt_local: undefined } }); return; } // image gone: send the expense without it
  let r;
  try { r = await fetch(`/api/groups/${o.group_id}/receipts`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': blob.type || 'image/jpeg', 'x-requested-with': 'botesplit', 'x-client-id': local, 'x-locale': getLocale() }, body: blob }); }
  catch { setOnline(false); throw new OfflineError(); }
  if (!r.ok) { const j = await r.json().catch(() => ({})); const e = new Error(j.error || `Error ${r.status}`); e.status = r.status; throw e; }
  const { id } = await r.json();
  await outbox.put({ ...o, payload: { ...o.payload, receipt_local: undefined, receipt_id: id } }); await kv.del(`blob:${local}`);
}

let flushing = null;
/** Sends the pending operations in order. Idempotent: a cut halfway through duplicates nothing. */
export function flush() {
  if (!state.user) return Promise.resolve();
  return (flushing ||= (async () => {
    let didSync = false;
    try {
      for (;;) {
        const batch = (await pendingOps()).filter((o) => o.status === 'pending').sort((a, b) => a.seq - b.seq).slice(0, 50);
        if (!batch.length) break;
        try { for (const o of batch) await uploadPendingReceipt(o); } catch (e) { if (e.offline || !e.status || e.status >= 500 || e.status === 401) break; for (const o of batch.filter((x) => x.payload?.receipt_local)) { await outbox.put({ ...o, status: 'failed', error: e.message }); } break; }
        const ops = (await pendingOps()).filter((o) => batch.some((b) => b.seq === o.seq && o.status === 'pending')).sort((a, b) => a.seq - b.seq).map(({ client_id, type, group_id, target_id, base_version, payload }) => ({ client_id, type, group_id, target_id, base_version, payload }));
        let res;
        try { res = await api('POST', '/api/sync', { ops }); } catch (e) { if (e.offline || e.status >= 500 || e.status === 401) break; for (const o of batch) await outbox.put({ ...o, status: 'failed', error: e.message }); break; }
        didSync = true;
        for (const r of res.results) {
          const o = (await pendingOps()).find((x) => x.client_id === r.client_id); if (!o) continue; // fresh copy: the receipt upload may have rewritten its payload
          if (r.status === 'ok') await outbox.del(o.seq);
          else if (r.status === 'conflict') await outbox.put({ ...o, status: 'conflict', reason: r.reason, current: r.current });
          else await outbox.put({ ...o, status: 'failed', error: r.error });
        }
        emit();
      }
    } finally { flushing = null; emit(); if (didSync) syncedListeners.forEach((f) => f()); }
  })());
}

/** Conflict and error resolution from the UI. */
export const discardOp = async (o) => { await outbox.del(o.seq); if (o.payload?.receipt_local) await kv.del(`blob:${o.payload.receipt_local}`); emit(); };
// A retry after a conflict/rejection is a new decision: it gets a new client_id (the server remembers the previous one's result).
export async function retryOp(o, patch = {}) { await outbox.put({ ...o, client_id: uuid(), status: 'pending', reason: undefined, current: undefined, error: undefined, ...patch }); emit(); return flush(); }

// ---------------- optimistic view: server data + pending changes ----------------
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
    } catch (e) { if (!(e instanceof FinanceError)) throw e; } // operation invalid for the current state: the server will reject it when syncing
  }
  void meId; return { ...d, ...computeBalances(d), summary: summarize(d) };
}

/** Sign-out: wipes EVERYTHING stored on the device (cache and queue). */
export async function wipeLocal() { await wipeAll(); }
export const saveMe = (u) => kv.set('me', u);
export const loadMe = () => kv.get('me');

/** After signing in: if it is a different person from the last user of this device, their local data is wiped. */
export async function switchUser(u) { const prev = await loadMe(); if (prev && prev.id !== u.id) await wipeLocal(); await saveMe(u); }

// Derive the offline summary from the same snapshot and queue as the group page.
// Never persist the projection, so another visit cannot apply a change twice.
export async function offlineGroups(groups) {
  const ops = (await pendingOps()).filter((op) => op.status === 'pending');
  if (!ops.length) return groups;
  const userId = state.user.id;
  return Promise.all(groups.map(async (group) => {
    const relevant = ops.filter((op) => op.group_id === group.id || op.group_id === undefined);
    if (!relevant.length) return group;
    const entry = await kv.get(`${userId}:/api/groups/${group.id}/data`);
    if (!entry || state.user?.id !== userId) return group;
    const view = overlay(entry.data, relevant);
    const me = view.members.find((member) => member.id === view.me);
    return { ...group, my_balance: me?.net ?? group.my_balance, total_spent: view.totalSpent, pool_balance: view.pool.balance };
  }));
}
