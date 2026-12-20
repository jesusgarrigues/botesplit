// Utilidades compartidas de la interfaz.
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
import { state, api } from './store.js';
export { state, api };

export const CAT_ICON = { comida: '🍽️', supermercado: '🛒', transporte: '🚗', alojamiento: '🏨', ocio: '🎉', casa: '🏠', salud: '💊', compras: '🛍️', viajes: '✈️', otros: '🧾' };
export const CAT_NAME = { comida: 'Comida', supermercado: 'Supermercado', transporte: 'Transporte', alojamiento: 'Alojamiento', ocio: 'Ocio', casa: 'Casa', salud: 'Salud', compras: 'Compras', viajes: 'Viajes', otros: 'Otros' };

export const money = (c, cur = 'EUR') => new Intl.NumberFormat(undefined, { style: 'currency', currency: cur }).format((c || 0) / 100);
export const signed = (c, cur) => `<span class="amount ${c > 0 ? 'pos' : c < 0 ? 'neg' : ''}">${c > 0 ? '+' : ''}${money(c, cur)}</span>`;
export function parseMoney(v) {
  const s = String(v).trim().replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  const n = Math.round(parseFloat(s) * 100);
  if (!Number.isFinite(n)) throw new Error('Importe no válido');
  return n;
}
export const fromCents = (c) => (c / 100).toFixed(2);
export const fdate = (d) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
export const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
export const initial = (n) => (n || '?').trim().slice(0, 1).toUpperCase();
export const avatar = (name, color = '#64748b') => `<span class="avatar" style="background:${esc(color)}">${esc(initial(name))}</span>`;

export function toast(msg, err = false) {
  const t = document.createElement('div'); t.className = `toast${err ? ' err' : ''}`; t.textContent = msg;
  if (err) t.setAttribute('role', 'alert');
  $('#toasts').append(t); setTimeout(() => t.remove(), err ? 6000 : 3000);
}

// Asocia cada <label> con el campo que le sigue (lectores de pantalla) sin repetir ids a mano.
let seq = 0;
export function autoLabel(root = document) {
  $$('label:not(.inline)', root).forEach((l) => {
    if (l.htmlFor || l.querySelector('input,select,textarea')) return;
    const f = l.nextElementSibling?.matches('input,select,textarea') ? l.nextElementSibling : l.nextElementSibling?.querySelector?.('input,select,textarea');
    if (f) { f.id ||= `f${++seq}`; l.htmlFor = f.id; }
  });
}

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
export function modal(title, html, mount) {
  const opener = document.activeElement; const tid = `mt${++seq}`;
  const bg = document.createElement('div'); bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="${tid}"><h2><span id="${tid}">${esc(title)}</span><button class="icon" data-close aria-label="Cerrar">✕</button></h2><div class="mbody">${html}</div></div>`;
  const dlg = $('.modal', bg);
  const close = () => { bg.remove(); document.removeEventListener('keydown', onKey, true); if (!$('.modal-bg')) document.body.style.overflow = ''; opener?.focus?.(); };
  function onKey(e) { // Esc cierra; Tab queda atrapado dentro del diálogo
    if (!bg.isConnected || [...document.querySelectorAll('.modal-bg')].pop() !== bg) return;
    if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
    if (e.key !== 'Tab') return;
    const f = $$(FOCUSABLE, dlg).filter((x) => x.offsetParent !== null); if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); } else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
  }
  document.addEventListener('keydown', onKey, true);
  bg.addEventListener('click', (e) => { if (e.target === bg || e.target.closest('[data-close]')) close(); });
  document.body.append(bg); document.body.style.overflow = 'hidden';
  autoLabel(bg); mount?.($('.mbody', bg), close);
  (dlg.querySelector('input:not([type=checkbox]),select,textarea') || dlg.querySelector('[data-close]')).focus();
  return close;
}
export const confirmBox = (msg) => new Promise((res) => {
  const close = modal('Confirmar', `<p>${esc(msg)}</p><div class="row"><button class="ghost grow" data-no>Cancelar</button><button class="danger grow" data-yes>Aceptar</button></div>`, (b, c) => {
    $('[data-no]', b).onclick = () => { c(); res(false); }; $('[data-yes]', b).onclick = () => { c(); res(true); };
  });
  void close;
});

// Ejecuta una acción mostrando errores como aviso.
export const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, true); } };

export function applyTheme() {
  document.documentElement.dataset.theme = state.user?.theme || 'auto';
  const dark = document.documentElement.dataset.theme === 'dark' || (document.documentElement.dataset.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#0e1514' : '#0f766e');
}

// ---------- WebAuthn nativo (huella / rostro) ----------
const b64u = {
  dec: (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); const p = atob(s + '==='.slice((s.length + 3) % 4)); return Uint8Array.from(p, (c) => c.charCodeAt(0)).buffer; },
  enc: (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
};
export const passkeysSupported = () => !!window.PublicKeyCredential;

export async function registerPasskey(name) {
  const o = await api('POST', '/api/passkey/register/options');
  const cred = await navigator.credentials.create({ publicKey: {
    ...o, challenge: b64u.dec(o.challenge), user: { ...o.user, id: b64u.dec(o.user.id) },
    excludeCredentials: (o.excludeCredentials || []).map((c) => ({ ...c, id: b64u.dec(c.id) })),
  } });
  const r = cred.response;
  await api('POST', '/api/passkey/register/verify', { name, response: {
    id: cred.id, rawId: b64u.enc(cred.rawId), type: cred.type, clientExtensionResults: cred.getClientExtensionResults(), authenticatorAttachment: cred.authenticatorAttachment,
    response: { clientDataJSON: b64u.enc(r.clientDataJSON), attestationObject: b64u.enc(r.attestationObject), transports: r.getTransports?.() || [] },
  } });
}
export async function loginWithPasskey() {
  const { options: o, cid } = await api('POST', '/api/passkey/login/options');
  const cred = await navigator.credentials.get({ publicKey: { ...o, challenge: b64u.dec(o.challenge), allowCredentials: [] } });
  const r = cred.response;
  return api('POST', '/api/passkey/login/verify', { cid, response: {
    id: cred.id, rawId: b64u.enc(cred.rawId), type: cred.type, clientExtensionResults: cred.getClientExtensionResults(), authenticatorAttachment: cred.authenticatorAttachment,
    response: { clientDataJSON: b64u.enc(r.clientDataJSON), authenticatorData: b64u.enc(r.authenticatorData), signature: b64u.enc(r.signature), userHandle: r.userHandle ? b64u.enc(r.userHandle) : undefined },
  } });
}

// ---------- Web Push ----------
export async function enablePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('Este navegador no admite avisos push (en iPhone, instala primero la app en la pantalla de inicio)');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Permiso de notificaciones denegado');
  const { key, enabled } = await api('GET', '/api/push/key');
  if (!enabled) throw new Error('El administrador ha desactivado los avisos push');
  const reg = await navigator.serviceWorker.ready;
  const raw = atob(key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (key.length % 4)) % 4));
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)) });
  await api('POST', '/api/push/subscribe', sub.toJSON());
}
export async function disablePush() {
  const reg = await navigator.serviceWorker?.ready; const sub = await reg?.pushManager.getSubscription();
  if (sub) { await api('POST', '/api/push/unsubscribe', { endpoint: sub.endpoint }); await sub.unsubscribe(); }
}
export const pushActive = async () => { try { return !!(await (await navigator.serviceWorker.ready).pushManager.getSubscription()); } catch { return false; } };

// Instalación como app
export const install = { prompt: null };
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); install.prompt = e; });
export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;
export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
