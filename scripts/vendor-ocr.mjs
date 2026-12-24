// Copies the self-hosted OCR assets (tesseract.js worker, WASM core, language models) into public/vendor/tesseract.
// Nothing is fetched from a CDN at runtime: receipts never leave the device unless the admin enables the AI provider.
// Usage: node scripts/vendor-ocr.mjs   |   OCR_LANGS="eng spa jpn" node scripts/vendor-ocr.mjs   (needs @tesseract.js-data/<lang> installed)
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(root, 'public', 'vendor', 'tesseract');
const nm = path.join(root, 'node_modules');
const langs = (process.env.OCR_LANGS || 'eng spa fra deu ita por nld pol tur ind vie cat glg rus ukr chi_sim ara jpn kor hin ben tha fas urd').split(/\s+/).filter(Boolean);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'core'), { recursive: true }); fs.mkdirSync(path.join(out, 'lang'), { recursive: true });
fs.copyFileSync(path.join(nm, 'tesseract.js/dist/tesseract.min.js'), path.join(out, 'tesseract.min.js'));
fs.copyFileSync(path.join(nm, 'tesseract.js/dist/worker.min.js'), path.join(out, 'worker.min.js'));
// LSTM-only core variants (plain, SIMD, relaxed-SIMD; the .wasm.js files embed the WebAssembly): tesseract.js picks the fastest the browser supports
const core = path.join(nm, 'tesseract.js-core');
for (const f of fs.readdirSync(core).filter((n) => /^tesseract-core(-simd|-relaxedsimd)?-lstm\.(js|wasm\.js)$/.test(n))) fs.copyFileSync(path.join(core, f), path.join(out, 'core', f));
for (const l of langs) {
  const src = path.join(nm, '@tesseract.js-data', l, '4.0.0_best_int', `${l}.traineddata.gz`);
  if (!fs.existsSync(src)) { console.warn(`skipped ${l}: @tesseract.js-data/${l} not installed`); continue; }
  fs.copyFileSync(src, path.join(out, 'lang', `${l}.traineddata.gz`));
}
const size = (d) => fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).reduce((a, f) => a + fs.statSync(path.join(f.parentPath, f.name)).size, 0);
console.log(`OCR assets ready: ${langs.length} languages, ${(size(out) / 1048576).toFixed(1)} MB`);
