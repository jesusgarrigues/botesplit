// Usage: node scripts/i18n.mjs extract   → rewrites shared/locales/en.json from every t()/tp()/N_()/error helper in the source
//        node scripts/i18n.mjs check     → verifies every locale: same keys, same {placeholders}, valid plural forms
import fs from 'node:fs';
import path from 'node:path';
import { SUPPORTED } from '../shared/i18n.js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const localesDir = path.join(root, 'shared', 'locales');
const roots = ['src', 'shared', 'public'];
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'locales' || e.name === 'vendor' || e.name === 'icons' ? [] : walk(path.join(d, e.name))) : /\.(js|mjs)$/.test(e.name) ? [path.join(d, e.name)] : []));
const Q = String.raw`(?:'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"|` + '`((?:\\\\.|[^`\\\\$])*)`)';
const unq = (m) => (m[1] ?? m[2] ?? m[3]).replace(/\\(['"`\\])/g, '$1').replace(/\\n/g, '\n');

/** Technical messages that stay in English (developer-facing; not worth translating into every language). */
export const UNTRANSLATED = new Set(['Security header missing', 'Origin not allowed', 'Invalid origin', 'Unknown operation', 'Unknown split type', 'Invalid split', 'Duplicate participant', 'Invalid receipt',
  'Receipt limit reached', 'Invalid country', 'Invalid URL', 'Invalid colour', 'Too many devices', 'Too many tokens', 'Notification service not allowed', 'The AI provider address is not allowed',
  'The AI provider must use HTTPS', 'Unknown payment method', 'Provider not available', 'Invalid sign-in response', 'Conflict', 'Invalid image', 'Invalid redirect address', 'PKCE with S256 is required', 'Too many registered applications', 'Unknown application', 'Unsupported response type']);

export function extract() {
  const singles = new Set(); const plurals = new Map();
  const callers = ['t', 'N_', 'bad', 'forbidden', 'notFound', 'unauthorized', 'conflict', 'fail'];
  const reSingle = new RegExp(String.raw`(?:(?<![\w.$])(?:${callers.join('|')})|\btr\.t)\(\s*${Q}`, 'g');
  const reHttp = new RegExp(String.raw`HttpError\(\s*\d+\s*,\s*${Q}`, 'g');
  const rePlural = new RegExp(String.raw`(?:(?<![\w.$])tp|\btr\.tp)\(\s*${Q}\s*,\s*${Q}`, 'g');
  for (const r of roots) for (const f of walk(path.join(root, r))) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(reSingle)) singles.add(unq(m));
    for (const m of src.matchAll(reHttp)) singles.add(unq(m));
    for (const m of src.matchAll(rePlural)) { const one = m[1] ?? m[2] ?? m[3]; const other = m[4] ?? m[5] ?? m[6]; plurals.set(one, other); }
  }
  for (const k of plurals.keys()) singles.delete(k);
  return { singles: [...singles].filter((x) => x.trim() && !UNTRANSLATED.has(x)).sort(), plurals };
}
const placeholders = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const cmd = process.argv[2];
  const { singles, plurals } = extract();
  if (cmd === 'extract') {
    const en = {}; for (const k of singles) en[k] = k; for (const [one, other] of plurals) en[one] = { one, other };
    fs.writeFileSync(path.join(localesDir, 'en.json'), `${JSON.stringify(Object.fromEntries(Object.entries(en).sort(([a], [b]) => a.localeCompare(b))), null, 1)}\n`);
    console.log(`en.json: ${singles.length} strings + ${plurals.size} plurals`);
  } else if (cmd === 'check') {
    const en = JSON.parse(fs.readFileSync(path.join(localesDir, 'en.json'), 'utf8')); let bad = 0;
    const missingInEn = [...singles, ...plurals.keys()].filter((k) => !(k in en)); if (missingInEn.length) { console.log('NOT IN en.json (run extract):', missingInEn.slice(0, 5)); bad++; }
    for (const code of SUPPORTED.filter((c) => c !== 'en')) {
      let cat; try { cat = JSON.parse(fs.readFileSync(path.join(localesDir, `${code}.json`), 'utf8')); } catch { console.log(`${code}: file missing`); bad++; continue; }
      const miss = Object.keys(en).filter((k) => !(k in cat)); const extra = Object.keys(cat).filter((k) => !(k in en));
      const valid = (source, value) => typeof value === 'string' && value.trim()
        && placeholders(source) === placeholders(value)
        && (source.match(/<code>.*?<\/code>/g) || []).sort().join() === (value.match(/<code>.*?<\/code>/g) || []).sort().join();
      const ph = Object.keys(en).filter(k => k in cat && typeof en[k] === 'string' && !valid(en[k], cat[k]));
      const plBad = Object.keys(en).filter(k => {
        if (typeof en[k] !== 'object' || !(k in cat)) return false;
        const forms = cat[k];
        return !forms?.other || Object.entries(forms).some(([form, text]) =>
          !['zero', 'one', 'two', 'few', 'many', 'other'].includes(form) || !valid(en[k].other, text));
      });
      if (miss.length || extra.length || ph.length || plBad.length) { bad++; console.log(`${code}: missing ${miss.length}, extra ${extra.length}, invalid translations ${ph.length}, bad plurals ${plBad.length}`, miss.slice(0, 3), ph.slice(0, 3), plBad.slice(0, 3)); }
    }
    console.log(bad ? 'FAILED' : 'all locales complete'); process.exit(bad ? 1 : 0);
  }
}
