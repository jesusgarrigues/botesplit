import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAmount, parseDate, parseReceiptText } from '../../shared/receipt-parse.js';

test('amounts: decimal/thousand separators in every convention', () => {
  const cases = [['12,50', 1250], ['12.50', 1250], ['1.234,56', 123456], ['1,234.56', 123456], ['€ 3,5', 350], ['1.234', 123400], ['0,99', 99], ['1 234,56', 123456], ['$1,000', 100000]];
  for (const [raw, cents] of cases) assert.equal(parseAmount(raw.replace(/\s/g, '')), cents, raw);
  assert.equal(parseAmount('abc'), null); assert.equal(parseAmount('0,00'), null);
});
test('dates: ISO, dd/mm/yyyy, mm/dd (when unambiguous or preferred), 2-digit years, Japanese', () => {
  const now = new Date('2026-12-20');
  assert.equal(parseDate('2026-12-02', { now }), '2026-12-02'); assert.equal(parseDate('Fecha: 15/11/2026 12:30', { now }), '2026-11-15'); assert.equal(parseDate('11/25/2026', { now }), '2026-11-25');
  assert.equal(parseDate('02/03/2026', { now }), '2026-03-02'); assert.equal(parseDate('02/03/2026', { now, preferMDY: true }), '2026-02-03'); assert.equal(parseDate('5.1.26', { now }), '2026-01-05');
  assert.equal(parseDate('2026年11月3日', { now }), '2026-11-03'); assert.equal(parseDate('31/02/2026', { now }), null); assert.equal(parseDate('no date here', { now }), null); assert.equal(parseDate('12/12/1999', { now }), null);
});
const SAMPLES = {
  es: ['MERCADONA S.A.\nC/ Mayor 12  Tel 912345678\nFECHA 02/12/2026 13:45\nLeche 1,20\nPan 0,85\nSUBTOTAL 21,10\nIVA 10% 2,35\nTOTAL 23,45\nEFECTIVO 30,00\nCAMBIO 6,55', { merchant: 'MERCADONA S.A.', date: '2026-12-02', amount: 2345 }],
  en: ['Joe\'s Diner\n123 Main St\n12/25/2026\nBurger 12.00\nFries 4.50\nSubtotal 16.50\nTax 1.32\nTotal Due $17.82\nCash 20.00\nChange 2.18', { merchant: "Joe's Diner", date: '2026-12-25', amount: 1782 }],
  de: ['REWE Markt GmbH\nDatum: 03.12.2026\nBrot 2,49\nMwSt 7% 0,16\nSumme EUR 12,34\nGegeben 20,00\nRückgeld 7,66', { merchant: 'REWE Markt GmbH', date: '2026-12-03', amount: 1234 }],
  fr: ['BOULANGERIE DUPONT\n04/12/2026\nBaguette 1,10\nTVA 5,5% 0,06\nTOTAL A PAYER 8,60', { merchant: 'BOULANGERIE DUPONT', date: '2026-12-04', amount: 860 }],
  ja: ['セブンイレブン\n2026年12月5日\nお茶 150\n合計 1,280.00', { merchant: 'セブンイレブン', date: '2026-12-05', amount: 128000 }],
  ru: ['Магазин Пятёрочка\n06.12.2026\nХлеб 45,00\nИТОГО 389,90', { merchant: 'Магазин Пятёрочка', date: '2026-12-06', amount: 38990 }],
};
for (const [lang, [text, want]] of Object.entries(SAMPLES)) test(`receipt text (${lang}): merchant, date and the real total (not subtotal/tax/cash/change)`, () => { assert.deepEqual(parseReceiptText(text, { now: new Date('2026-12-20') }), want); });
test('garbage in → nothing invented', () => { assert.deepEqual(parseReceiptText('#### ~~ ..', {}), { merchant: null, date: null, amount: null }); assert.deepEqual(parseReceiptText('', {}), { merchant: null, date: null, amount: null }); });

test('Chinese receipt with spaced labels, full-width digits and a discount', () => {
  const r = parseReceiptText('超市\n日 期：２０２５ 年 ３ 月 ８ 日\n合 计 120.00\n优惠 20.50\n实 付 ￥９９．５０\n现金收款 200.00\n找零 100.50');
  assert.deepEqual(r, { merchant: '超市', amount: 9950, date: '2025-03-08' });
});
test('local receipt numerals use the same minor units', () => {
  for (const total of ['١٢٫٥٠', '۱۲٫۵۰', '१२.५०', '১২.৫০', '๑๒.๕๐']) {
    assert.equal(parseReceiptText(total).amount, 1250);
  }
});
