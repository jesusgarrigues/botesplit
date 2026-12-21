import { $, $$, api, esc, guard, modal, toast, state } from './ui.js';
import { t } from './i18n.js';

export const phoneField = (value = '') => `<label>${esc(t('Phone (optional)'))}</label>
  <input name="phone" type="tel" autocomplete="tel" maxlength="24" placeholder="+34 612 345 678" pattern="[+][0-9 ]{7,22}" value="${esc(value || '')}">
  <small class="muted">${esc(t('Include the country code. Only you can see this number.'))}</small>`;

const labels = () => ({ email: t('Email'), sms: 'SMS', telegram: 'Telegram' });
function enterCode(channel, done) {
  modal(labels()[channel], `<form><label>${esc(t('Enter the six-digit code within 10 minutes'))}</label>
    <input required name="code" autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6">
    <p></p><button class="block">${esc(t('Verify'))}</button></form>`, (b, close) => {
    $('form', b).onsubmit = guard(async (e) => {
      e.preventDefault();
      await api('POST', '/api/me/channels/verify', { channel, code: e.target.code.value });
      if (channel === 'email') state.user.email_verified = true;
      close(); toast(t('Verified')); done();
    });
  });
}

function request(channel, done, bot) {
  const telegram = channel === 'telegram';
  const address = channel === 'sms' ? state.user.phone : state.user.email;
  modal(labels()[channel], `<form>${telegram ? `
    <p>${esc(t('Start a private chat with the bot, then enter your numeric Telegram user ID.'))}</p>
    ${/^[a-zA-Z0-9_]+$/.test(bot) ? `<a href="https://t.me/${bot}" target="_blank" rel="noopener noreferrer">@${bot}</a>` : ''}
    <label>Telegram ID</label><input name="chat" inputmode="numeric" pattern="[1-9][0-9]{3,15}" required>`
    : `<p>${esc(address)}</p>`}
    <p></p><button class="block">${esc(t('Send verification code'))}</button></form>`, (b, close) => {
    $('form', b).onsubmit = guard(async (e) => {
      e.preventDefault();
      const btn = $('button', b); btn.disabled = true;
      try {
        await api('POST', '/api/me/channels/request', { channel, chat: e.target.chat?.value });
        close(); enterCode(channel, done);
      } finally { btn.disabled = false; }
    });
  });
}

export function inviteVerification() {
  if (state.config.channels?.email && state.user.email && !state.user.email_verified) request('email', () => {}, '');
}

export function channelPanel({ available, items }) {
  return `<section class="card"><h3>${esc(t('More ways to receive alerts'))}</h3>
    <p class="muted small">${esc(t('Receive a private reminder for in-app alerts. Names and amounts stay in BoteSplit.'))}</p>
    ${Object.entries(labels()).map(([key, name]) => {
      const row = items.find((c) => c.channel === key);
      const ready = key === 'telegram' || (key === 'email' ? state.user.email : state.user.phone);
      const hint = !available[key] ? t('Provider not configured') : !ready ? t('Save your contact details first') : row?.verified ? t('Verified') : t('Not verified');
      return `<div class="channel"><div class="grow"><b>${esc(name)}</b><div class="muted small">${esc(hint)}</div></div>
        ${row?.verified ? `<label class="inline"><input type="checkbox" data-channel="${key}" aria-label="${esc(name)}" ${row.enabled ? 'checked' : ''} ${!available[key] && !row.enabled ? 'disabled' : ''}></label>
          ${key === 'telegram' ? `<button id="unlink-tg" class="ghost sm">${esc(t('Disconnect'))}</button>` : ''}`
          : available[key] && ready ? `<button class="sm ghost" data-request="${key}">${esc(t('Verify'))}</button>
          ${row?.expires > Date.now() ? `<button class="sm" data-code="${key}">${esc(t('Enter code'))}</button>` : ''}` : ''}</div>`;
    }).join('')}</section>`;
}
export function bindChannels(channels, route) {
  $$('[data-request]').forEach((el) => { el.onclick = () => request(el.dataset.request, route, channels.bot); });
  $$('[data-code]').forEach((el) => { el.onclick = () => enterCode(el.dataset.code, route); });
  $$('[data-channel]').forEach((el) => {
    el.onchange = guard(async () => {
      el.disabled = true;
      try { await api('PUT', '/api/me/channels', { channel: el.dataset.channel, enabled: el.checked }); toast(t('Preferences saved')); }
      catch (err) { el.checked = !el.checked; throw err; }
      finally { el.disabled = false; }
    });
  });
  $('#unlink-tg')?.addEventListener('click', guard(async () => { await api('DELETE', '/api/me/channels/telegram', {}); route(); }));
}
