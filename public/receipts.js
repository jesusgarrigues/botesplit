// Receipt (ticket) handling in the browser: image preparation, LOCAL OCR (self-hosted tesseract.js) and optional AI reading.
import { t, getLocale, browserRegion } from './i18n.js';
import { api } from './store.js';

/** Downscales and re-encodes the photo as JPEG (max 1600 px): smaller uploads, EXIF/GPS metadata dropped, and HEIC/odd formats normalised. */
export async function prepareImage(file) {
  const bmp = await createImageBitmap(file).catch(() => { throw new Error(t('Could not open that image')); });
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error(t('Could not open that image')))), 'image/jpeg', 0.82));
}

const OCR_BY_UI = { en: 'eng', es: 'spa', fr: 'fra', de: 'deu', it: 'ita', pt: 'por', nl: 'nld', pl: 'pol', tr: 'tur', id: 'ind', vi: 'vie', ca: 'cat', gl: 'glg', ru: 'rus', uk: 'ukr',
  ar: 'ara', ja: 'jpn', ko: 'kor', zh: 'chi_sim', hi: 'hin', bn: 'ben', th: 'tha', fa: 'fas', ur: 'urd' };
let scriptLoaded; const loadScript = () => (scriptLoaded ||= new Promise((res, rej) => { const s = document.createElement('script'); s.src = '/vendor/tesseract/tesseract.min.js'; s.onload = res; s.onerror = () => { scriptLoaded = null; s.remove(); rej(new Error(t('The local reader is not installed on this server'))); }; document.head.append(s); }));

/** Which OCR languages this server hosts (cached for offline use). */
let available;
export async function ocrLanguages() {
  const key = 'bs.ocr.languages';
  try {
    available = (await api('GET', '/api/ocr/languages')).languages;
    localStorage.setItem(key, JSON.stringify(available));
  } catch {
    try { available ||= JSON.parse(localStorage.getItem(key)); } catch { /* storage disabled */ }
  }
  return Array.isArray(available) ? available : ['eng'];
}

/** Local OCR: the image never leaves the device. Returns the parsed { merchant, date, amount, text }. */
export async function readLocally(blob, onProgress) {
  const { parseReceiptText } = await import('/shared/receipt-parse.js');
  await loadScript();
  const have = await ocrLanguages(); const ui = OCR_BY_UI[getLocale()];
  const langs = [...new Set([ui, 'eng'].filter((l) => l && have.includes(l)))]; if (!langs.length) throw new Error(t('No reading language is available on this server'));
  const worker = await globalThis.Tesseract.createWorker(langs, 1, { workerPath: '/vendor/tesseract/worker.min.js', corePath: '/vendor/tesseract/core', langPath: '/vendor/tesseract/lang', workerBlobURL: false, gzip: true,
    logger: (m) => { if (m.status === 'recognizing text') onProgress?.(m.progress); } });
  try {
    const { data } = await worker.recognize(blob);
    return { ...parseReceiptText(data.text, { preferMDY: browserRegion() === 'US' }), text: data.text };
  } finally { await worker.terminate(); }
}

/** Optional AI reading (server-side provider configured by the administrator). Needs the receipt stored on the server first. */
export const readWithAi = (receiptId) => api('POST', `/api/receipts/${receiptId}/extract`, {});
export async function uploadReceipt(groupId, blob) {
  const r = await fetch(`/api/groups/${groupId}/receipts`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': blob.type, 'x-requested-with': 'botesplit', 'x-locale': getLocale(), 'x-client-id': crypto.randomUUID() }, body: blob });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `Error ${r.status}`); return j.id;
}
