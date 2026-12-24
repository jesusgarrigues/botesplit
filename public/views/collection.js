import { $, $$, api, esc, money, modal, toast, guard, confirmBox } from '../ui.js';
import { fmtDate, fmtDateTime, t } from '../i18n.js';
import { partsLabel } from './pay.js';

const confirmed = s => t('Received') + ' · ' + fmtDateTime(s.received_at.replace(' ', 'T') + 'Z');

export function paymentStatus(s, v, online) {
  if (s.kind === 'forgive' || s._pending) return '';
  return `<div class="payment-status">${s.received_at
    ? `<span class="pos">✓ ${esc(confirmed(s))}</span><button class="ghost sm" data-proof="${s.id}">${esc(t('Download acknowledgment'))}</button>`
    : `<span class="muted">${esc(t('Receipt unconfirmed'))}</span>${s.to_member === v.me && !v.group.archived && online
      ? `<button class="ghost sm" data-received="${s.id}">${esc(t('Confirm receipt of funds'))}</button>` : ''}`}</div>`;
}

function download(s, group, name) {
  const lines = ['BoteSplit · ' + t('Recorded payments') + ' #' + s.id, group.name,
    name(s.actual_payer || s.from_member) + ' → ' + name(s.to_member),
    money(s.amount, group.currency) + ' · ' + fmtDate(s.date), partsLabel(s.parts), confirmed(s),
    t('Only record payments already made. BoteSplit does not transfer money.')];
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }));
  a.download = 'BoteSplit-' + group.id + '-' + s.id + '.txt';
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

export function bindCollection(v, plan, name, refresh) {
  const g = v.group;
  const payment = id => v.settlements.find(s => s.id === Number(id));
  for (const b of $$('[data-proof]')) b.onclick = () => download(payment(b.dataset.proof), g, name);
  for (const b of $$('[data-received]')) b.onclick = guard(async () => {
    const s = payment(b.dataset.received);
    if (!await confirmBox([t('Confirm receipt of funds'), name(s.actual_payer || s.from_member), money(s.amount, g.currency), fmtDate(s.date)].join(' · '))) return;
    await api('POST', '/api/groups/' + g.id + '/payments/' + s.id + '/confirm', {});
    await refresh();
  });
  for (const b of $$('[data-request]')) b.onclick = guard(async () => {
    const s = plan[b.dataset.request];
    const url = location.origin + '/#/g/' + g.id + '?start=payment&from=' + s.from + '&to=' + s.to;
    const qr = (await import('/qr.js')).default(0, 'M');
    qr.addData(url); qr.make();
    const text = [g.name, s.from_label || name(s.from), '→', s.to_label || name(s.to), money(s.amount, g.currency)].join(' ');
    modal(t('Request payment'), `<div class="pay-request"><b>${esc(text)}</b>
      <img alt="QR" src="${qr.createDataURL(6)}">
      <small>${esc(t('Only group members can open this link.'))}</small>
      <button class="block" id="send-request">${esc(t('Share link'))}</button>
      <button class="ghost block" id="copy-request">${esc(t('Copy'))}</button></div>`, body => {
      const copy = async () => { await navigator.clipboard.writeText(url); toast(t('Link copied')); };
      $('#copy-request', body).onclick = guard(copy);
      $('#send-request', body).onclick = guard(async () => {
        if (!navigator.share) return copy();
        try { await navigator.share({ text, url }); } catch (e) { if (e.name !== 'AbortError') throw e; }
      });
    });
  });
}
