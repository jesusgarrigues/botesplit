/* Escote · Service Worker. El servidor sustituye el marcador de VERSION por un hash del contenido (versión automática). */
const VERSION = '__BUILD__';
const CACHE = `escote-${VERSION}`;
const SHELL = ['/', '/style.css', '/app.js', '/ui.js', '/store.js', '/idb.js', '/profile.js', '/admin.js', '/views/group.js', '/shared/finance.js', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon.svg'];

// Instalación atómica: o se cachea TODA la aplicación de esta versión o ninguna (nunca versiones mezcladas).
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('escote-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });

// Interfaz: caché primero (arranca al instante y sin conexión). Datos (/api, /auth, /mcp): nunca por la caché del SW;
// los datos offline los gestiona la aplicación en IndexedDB.
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || /^\/(api|auth|mcp|healthz)\b/.test(u.pathname)) return;
  e.respondWith((async () => {
    const hit = await caches.match(e.request.mode === 'navigate' ? '/' : e.request, { ignoreSearch: true });
    return hit || fetch(e.request).catch(() => (e.request.mode === 'navigate' ? caches.match('/') : Response.error()));
  })());
});

// Sincronización en segundo plano (Chrome/Android): avisa a las ventanas abiertas para que vacíen la cola.
self.addEventListener('sync', (e) => { if (e.tag === 'escote-sync') e.waitUntil(self.clients.matchAll({ includeUncontrolled: true }).then((cs) => cs.forEach((c) => c.postMessage('flush')))); });

self.addEventListener('push', (e) => {
  let d; try { d = e.data.json(); } catch { d = { title: 'Escote', body: e.data?.text() || '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Escote', { body: d.body, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', data: { url: typeof d.url === 'string' && d.url.startsWith('/') ? d.url : '/' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close(); const url = e.notification.data?.url || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => { for (const c of cs) if ('focus' in c) { c.navigate(url); return c.focus(); } return self.clients.openWindow(url); }));
});
