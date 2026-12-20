// Mini envoltorio de IndexedDB (sin dependencias): caché de lecturas + cola de cambios pendientes.
const DB = 'escote-local'; let dbp;
function open() {
  return (dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('kv'); d.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true }).createIndex('client_id', 'client_id', { unique: true }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
}
const run = async (store, mode, fn) => { const d = await open(); return new Promise((res, rej) => { const t = d.transaction(store, mode); const s = t.objectStore(store); const q = fn(s); t.oncomplete = () => res(q?.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); }); };

export const kv = {
  get: (k) => run('kv', 'readonly', (s) => s.get(k)),
  set: (k, v) => run('kv', 'readwrite', (s) => s.put(v, k)),
  del: (k) => run('kv', 'readwrite', (s) => s.delete(k)),
};
export const outbox = {
  all: () => run('outbox', 'readonly', (s) => s.getAll()),
  add: (op) => run('outbox', 'readwrite', (s) => s.add(op)),
  put: (op) => run('outbox', 'readwrite', (s) => s.put(op)),
  del: (seq) => run('outbox', 'readwrite', (s) => s.delete(seq)),
  clear: () => run('outbox', 'readwrite', (s) => s.clear()),
};
export async function wipeAll() { await outbox.clear(); const d = await open(); await new Promise((res, rej) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').clear(); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
