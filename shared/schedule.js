// Calendar arithmetic in UTC prevents daylight-saving changes shifting the day.
// Keep the original anchor so January 31 → February 28 → March 31.
export function following(date, cadence, anchor) {
  const d = new Date(date + 'T00:00:00Z');
  if (cadence === 'weekly') d.setUTCDate(d.getUTCDate() + 7);
  else {
    d.setUTCMonth(d.getUTCMonth() + 2, 0);
    d.setUTCDate(Math.min(anchor, d.getUTCDate()));
  }
  return d.toISOString().slice(0, 10);
}

export function localDay(zone, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const fields = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return [fields.year, fields.month, fields.day].join('-');
}

// Suggest a future occurrence even when the template is years old.
export function firstDue(source, cadence, today) {
  const day = Number(source.slice(-2));
  if (source >= today) return following(source, cadence, day);
  if (cadence === 'weekly') {
    const week = 7 * 86400000;
    const start = Date.parse(source);
    return new Date(start + (Math.floor((Date.parse(today) - start) / week) + 1) * week).toISOString().slice(0, 10);
  }
  const previous = new Date(today);
  previous.setUTCDate(0);
  const candidate = following(previous.toISOString().slice(0, 10), cadence, day);
  return candidate > today ? candidate : following(today, cadence, day);
}

export function anchorFor(source, cadence, due) {
  const day = Number(source.slice(-2));
  const selected = Number(due.slice(-2));
  if (cadence !== 'monthly' || selected >= day) return selected;
  const next = new Date(due);
  next.setUTCDate(selected + 1);
  return next.getUTCDate() === 1 ? day : selected;
}
