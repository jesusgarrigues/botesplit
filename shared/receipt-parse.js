// Heuristic parser that turns raw OCR text of a receipt into { merchant, date, amount }. Pure and multilingual.
// It only PRE-FILLS a form: a person always reviews the result, so it favours "unknown" over a wrong guess.

const TOTAL_WORDS = ['grand total', 'total', 'totale', 'totaal', 'total a pagar', 'a pagar', 'importe', 'to pay', 'amount due', 'balance due', 'sum', 'suma', 'summe', 'gesamt', 'gesamtbetrag', 'zu zahlen',
  'à payer', 'a payer', 'montant', 'da pagare', 'importo', 'te betalen', 'razem', 'do zapłaty', 'do zaplaty', 'toplam', 'genel toplam', 'ödenecek', 'jumlah', 'total bayar', 'tổng', 'tổng cộng', 'thanh toán',
  'итого', 'к оплате', 'всего', 'всього', 'разом', 'до сплати', 'المجموع', 'الإجمالي', 'الاجمالي', '合計', '合计', '应付', '实付', '总计', '総計', '合計金額', 'お会計', '총액', '합계', '결제금액', 'รวม', 'ยอดรวม', 'कुल', 'মোট', 'مجموع', 'کل', 'total amount', 'montante', 'a pagar total'];
const SKIP_LINE = /(小计|找零|现金收款|优惠|折扣|税额|发票号码|sub-?\s?total|subtotale|tax|iva|vat|mwst|tva|btw|igic|cambio|change|vuelto|efectivo|cash|tendered|entregado|rendu|resto|rest|pagado|paid|descuento|discount|propina|tip)/i;
const MERCHANT_SKIP = /(日\s*期|电话|收银|单号|ticket|factura|invoice|receipt|recibo|rechnung|ricevuta|tel\b|tlf|www\.|http|cif|nif|vat\s?no|n[ºo°]\s?\d|fecha|date|hora|time|caja|mesa|table)/i;

/** "1.234,56" · "1,234.56" · "12,50" · "12.5" · "€ 3" → minor units (cents), or null. */
export function parseAmount(raw) {
  const s = String(raw).replace(/[^\d.,]/g, '');
  if (!/\d/.test(s)) return null;
  const lastDot = s.lastIndexOf('.'); const lastComma = s.lastIndexOf(',');
  let dec = -1;
  if (lastDot >= 0 && lastComma >= 0) dec = Math.max(lastDot, lastComma);
  else if (lastDot >= 0 || lastComma >= 0) { const i = Math.max(lastDot, lastComma); const tail = s.length - i - 1; const count = (s.match(/[.,]/g) || []).length; dec = tail === 3 && (count > 1 || s.slice(0, i).length <= 3) && tail === 3 ? -1 : i; if (count > 1 && tail !== 3) dec = -1; }
  const int = (dec >= 0 ? s.slice(0, dec) : s).replace(/[.,]/g, ''); const frac = dec >= 0 ? s.slice(dec + 1).slice(0, 2).padEnd(2, '0') : '00';
  if (!int && dec < 0) return null; const n = Number(`${int || '0'}.${frac}`);
  return Number.isFinite(n) && n > 0 && n < 1e9 ? Math.round(n * 100) : null;
}
// Consume the separator outside the capture for Safari versions without lookbehind.
const AMOUNT_RE = /(?:^|[^\d.,])(\d{1,3}(?:[.,\s]\d{3})*[.,]\d{1,2}|\d+[.,]\d{1,2})(?!\d)/g;
const amountsIn = (line) => [...line.matchAll(AMOUNT_RE)].map((m) => parseAmount(m[1].replace(/\s/g, ''))).filter(Boolean);

const hasTotalWord = (line) => { const l = line.toLowerCase(); return TOTAL_WORDS.some((w) => l.includes(w)); };

const realDate = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };

export function parseDate(text, { preferMDY = false, now = new Date() } = {}) {
  const maxYear = now.getFullYear() + 1; const ok = (y, m, d) => y >= 2000 && y <= maxYear && m >= 1 && m <= 12 && realDate(y, m, d);
  const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  let m = text.match(/(?:^|[^\d])(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/);
  if (m && ok(+m[1], +m[2], +m[3])) return iso(+m[1], +m[2], +m[3]);
  m = text.match(/(?:^|[^\d])(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)/);
  if (m) {
    let a = +m[1]; let b = +m[2]; const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    let d = a; let mo = b;
    if (a > 12) { d = a; mo = b; } else if (b > 12) { d = b; mo = a; } else if (preferMDY) { mo = a; d = b; }
    if (ok(y, mo, d)) return iso(y, mo, d);
  }
  m = text.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/); if (m && ok(+m[1], +m[2], +m[3])) return iso(+m[1], +m[2], +m[3]);
  return null;
}

export function parseReceiptText(text, opts = {}) {
  // Local digits and full-width punctuation are common on printed receipts.
  const digits = ['٠', '۰', '०', '০', '๐'];
  const normalized = String(text || '').normalize('NFKC')
    .replace(/[٠-٩۰-۹०-९০-৯๐-๙]/g, c => String(c.charCodeAt(0) - digits.find(d => c >= d && c.charCodeAt(0) < d.charCodeAt(0) + 10).charCodeAt(0)))
    .replace(/٫/g, '.').replace(/٬/g, ',')
    .replace(/([合总实应找小])[^\S\n\r]+([计付零])/g, '$1$2');
  const lines = normalized.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  // 1) Total: the largest amount on a "total" line (ignoring subtotal/tax/change lines); otherwise the largest plausible amount.
  let amount = null;
  const finalAmounts = lines.filter(l => /实付|应付/.test(l) && !SKIP_LINE.test(l)).flatMap(amountsIn);
  const totals = lines.filter((l) => hasTotalWord(l) && !SKIP_LINE.test(l)).flatMap(amountsIn);
  if (finalAmounts.length) amount = finalAmounts.at(-1);
  else if (totals.length) amount = Math.max(...totals);
  else { const all = lines.filter((l) => !SKIP_LINE.test(l)).flatMap(amountsIn); if (all.length) amount = Math.max(...all); }
  // 2) Date
  const date = parseDate(normalized, opts);
  // 3) Merchant: first meaningful text line
  const merchant = lines.find((l) => /\p{L}{3,}|\p{Script=Han}{2,}/u.test(l) && !MERCHANT_SKIP.test(l) && amountsIn(l).length === 0 && l.length <= 60) || null;
  return { merchant: merchant ? merchant.replace(/\s{2,}/g, ' ') : null, date, amount };
}
