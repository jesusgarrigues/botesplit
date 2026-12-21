// Browser i18n: picks the UI language (profile choice, else the phone/browser language), loads its catalog and exposes t()/tp().
import { LOCALES, SUPPORTED, negotiate, makeTranslator, dirOf } from '/shared/i18n.js';

export { LOCALES };
let tr = makeTranslator({}, 'en'); let current = 'en';
let pref = 'auto';
try { pref = localStorage.getItem('bs-locale') || 'auto'; } catch { /* Storage restricted by browser settings. */ }
export const t = (key, params) => tr.t(key, params);
export const tp = (one, other, count, params) => tr.tp(one, other, count, params);
export const getLocale = () => current;
export const getPref = () => pref;
/** BCP-47 region of the browser language (e.g. "US" for en-US), used for date-order hints. */
export const browserRegion = () => (navigator.language || '').split('-')[1]?.toUpperCase() || '';

/** pref: 'auto' (follow the device language) or a supported language code. */
export async function setLocale(newPref = 'auto') {
  pref = newPref === 'auto' || SUPPORTED.includes(newPref) ? newPref : 'auto';
  try { localStorage.setItem('bs-locale', pref); } catch { /* Keep this choice in memory. */ }
  const code = pref === 'auto' ? negotiate(navigator.languages?.length ? navigator.languages : [navigator.language]) : pref;
  let catalog = {};
  if (code !== 'en') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const r = await fetch(`/shared/locales/${code}.json`, { signal: controller.signal });
      if (r.ok) catalog = await r.json();
    } catch { /* offline and not cached: English fallback */ }
    finally { clearTimeout(timer); }
  }
  tr = makeTranslator(catalog, code); current = code;
  document.documentElement.lang = code; document.documentElement.dir = dirOf(code);
  const skip = document.querySelector('.skip'); if (skip) skip.textContent = tr.t('Skip to content');
  const boot = document.querySelector('.boot'); if (boot) boot.textContent = tr.t('Loading…');
  return code;
}
export const initI18n = () => setLocale(pref);

export const fmtMoney = (cents, cur = 'EUR') => new Intl.NumberFormat(current, { style: 'currency', currency: cur }).format((cents || 0) / 100);
export const fmtDate = (d) => new Date(`${d}T12:00:00`).toLocaleDateString(current, { day: 'numeric', month: 'short', year: 'numeric' });
export const fmtDateTime = (iso) => new Date(iso).toLocaleString(current, { dateStyle: 'medium', timeStyle: 'short' });
export const countryName = (code) => { try { return new Intl.DisplayNames([current], { type: 'region' }).of(code) || code; } catch { return code; } };
