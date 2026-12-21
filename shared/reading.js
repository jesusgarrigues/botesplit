// Treat both pasted and connected assistant output as untrusted data.
export function reading(value) {
  const { merchant, amount_cents, date } = value || {};
  if (!Number.isSafeInteger(amount_cents) || amount_cents < 1 || amount_cents > 999999999) return null;
  if (merchant !== undefined && merchant !== null && (typeof merchant !== 'string' || merchant.length > 120 || /[\r\n]/.test(merchant))) return null;
  if (date && (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)) return null;
  return { description: merchant?.trim() || '', amount: amount_cents, date: date || '' };
}
