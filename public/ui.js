// Shared UI utilities.
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
import { state, api } from './store.js';
import { t, fmtMoney, fmtDate } from './i18n.js';
export { state, api };

export const CAT_ICON = { food: '🍽️', groceries: '🛒', transport: '🚗', lodging: '🏨', leisure: '🎉', home: '🏠', health: '💊', shopping: '🛍️', travel: '✈️', other: '🧾' };
export const CAT_NAME = () => ({ food: t('Food & drink'), groceries: t('Groceries'), transport: t('Transport'), lodging: t('Lodging'), leisure: t('Leisure'), home: t('Home'), health: t('Health'), shopping: t('Shopping'), travel: t('Travel'), other: t('Other') });

export const money = fmtMoney;
export const signed = (c, cur) => `<span class="amount ${c > 0 ? 'pos' : c < 0 ? 'neg' : ''}">${c > 0 ? '+' : ''}${money(c, cur)}</span>`;
export function parseMoney(v) {
  const s = String(v).trim().replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  const n = Math.round(parseFloat(s) * 100);
  if (!Number.isFinite(n)) throw new Error(t('Invalid amount'));
  return n;
}
export const fromCents = (c) => (c / 100).toFixed(2);
export const fdate = fmtDate;
export const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
export const initial = (n) => (n || '?').trim().slice(0, 1).toUpperCase();
export const avatar = (name, color = '#64748b') => `<span class="avatar" data-avatar="${esc(color)}">${esc(initial(name))}</span>`;

// The CSP has no style-src 'unsafe-inline', so a style attribute would be dropped. Each member picks their
// own avatar colour, so it cannot be a class: it goes through the CSSOM, which the CSP allows. The views build
// their HTML as strings and insert it in many places, so one observer paints whatever turns up.
const HEX = /^#[0-9a-f]{3,8}$/i;
const paintAvatars = (root) => {
  const all = root.matches?.('[data-avatar]') ? [root, ...root.querySelectorAll('[data-avatar]')] : [...(root.querySelectorAll?.('[data-avatar]') || [])];
  for (const el of all) {
    const color = el.dataset.avatar;
    el.removeAttribute('data-avatar');
    if (HEX.test(color)) el.style.background = color;
  }
};
if (typeof MutationObserver === 'function') {
  new MutationObserver((records) => {
    for (const r of records) for (const node of r.addedNodes) if (node.nodeType === 1) paintAvatars(node);
  }).observe(document.documentElement, { childList: true, subtree: true });
  paintAvatars(document);
}

export function toast(msg, err = false) {
  const t = document.createElement('div'); t.className = `toast${err ? ' err' : ''}`; t.textContent = msg;
  if (err) t.setAttribute('role', 'alert');
  const last = $('#toasts').lastElementChild;
  if (!err && last?.className === 'toast' && last.textContent === msg) last.remove();
  $('#toasts').append(t); setTimeout(() => t.remove(), err ? 6000 : 3000);
}

// Associates each <label> with the field that follows it (screen readers) without hand-writing ids.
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
  bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="${tid}"><h2><span id="${tid}">${esc(title)}</span><button class="icon" data-close aria-label="${esc(t('Close'))}">✕</button></h2><div class="mbody">${html}</div></div>`;
  const dlg = $('.modal', bg);
  const close = () => { bg.dispatchEvent(new Event('dismiss')); bg.remove(); document.removeEventListener('keydown', onKey, true); if (!$('.modal-bg')) document.body.style.overflow = ''; opener?.focus?.(); };
  function onKey(e) { // Esc closes; Tab is trapped inside the dialog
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
  modal(t('Confirm'), `<p>${esc(msg)}</p><div class="row"><button class="ghost grow" data-no>${esc(t('Cancel'))}</button><button class="danger grow" data-yes>${esc(t('Accept'))}</button></div>`, (b, c) => {
    b.closest('.modal-bg').addEventListener('dismiss', () => res(false), { once: true });
    $('[data-no]', b).onclick = c;
    $('[data-yes]', b).onclick = () => { res(true); c(); };
  });
});

// Runs an action, showing errors as a toast.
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
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error(t('This browser does not support push notifications (on iPhone, install the app to the home screen first)'));
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(t('Notification permission denied'));
  const { key, enabled } = await api('GET', '/api/push/key');
  if (!enabled) throw new Error(t('The administrator has disabled push notifications'));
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

// Installing as an app
export const install = { prompt: null };
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); install.prompt = e; });
export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;
export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// Shared line icons. Each control supplies its own translated label.
const paths = {
  groups: 'M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M16 4a3.5 3.5 0 0 1 0 7m1 3q5 1 5 7',
  bell: 'M4 17h16l-2-4V9a6 6 0 0 0-12 0v4zM10 20q2 3 4 0',
  profile: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0',
  admin: 'M12 2l9 4v5q0 7-9 11Q3 18 3 11V6zM8 12l3 3 5-6',
  plus: 'M5 12h14M12 5v14',
  link: 'M10 7l3-3a5 5 0 0 1 7 7l-3 3M7 10l-3 3a5 5 0 0 0 7 7l3-3M8 16l8-8',
  home: 'M3 10l9-8 9 8v11h-7v-7h-4v7H3z',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 15v2',
};
export const icon = (key) => `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]}"/></svg>`;
