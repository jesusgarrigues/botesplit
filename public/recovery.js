import { $, api, esc, modal, toast } from './ui.js';
import { t } from './i18n.js';

export function recovery(login) {
  modal(t('Forgot your password?'), `<form id="recovery">
    <label>${esc(t('Username'))}<input name="username" autocomplete="username" autocapitalize="none" maxlength="32" required></label>
    <p class="muted small">${esc(t('If this account has a verified email, we will send a code there. Keep this window open.'))}</p>
    <fieldset hidden disabled>
      <label>${esc(t('Enter code'))}<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label>
      <p class="small" role="status">${esc(t('Enter the six-digit code within 10 minutes'))}</p>
      <label>${esc(t('New password'))}<input name="password" type="password" autocomplete="new-password" minlength="10" maxlength="128" required></label>
      <p class="muted small">${esc(t('At least 10 characters. A long phrase is better than a “weird” password.'))}</p>
    </fieldset>
    <p class="neg" role="alert"></p>
    <button class="block">${esc(t('Send verification code'))}</button>
  </form>`, (body, close) => {
    const form = $('form', body), step = $('fieldset', form), submit = $('button', form);
    const error = $('[role=alert]', form);
    form.username.value = login.username.value;
    let challenge;
    form.onsubmit = async ev => {
      ev.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      error.textContent = '';
      try {
        if (!challenge) {
          form.username.readOnly = true;
          const response = await api('POST', '/api/password/request', { username: form.username.value.trim() });
          if (!body.isConnected) return;
          challenge = response.challenge;
          step.hidden = step.disabled = false;
          submit.textContent = t('Change password');
          form.code.focus();
        } else {
          await api('POST', '/api/password/reset', { challenge, code: form.code.value, password: form.password.value });
          if (!body.isConnected) return;
          login.username.value = form.username.value.trim();
          login.password.value = '';
          close();
          toast(t('Saved') + ' · ' + t('Sign in'));
          login.password.focus();
        }
      } catch (e) {
        form.username.readOnly = !!challenge;
        error.textContent = e.message;
      } finally { submit.disabled = false; }
    };
  });
}
