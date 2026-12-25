# Contact verification and external alerts

In Profile, save an email address or an international phone number (for example `+34612345678`). Under More ways to receive alerts, verify each destination and turn on the channels you want. Registration also offers verification when an email address and a mail provider are available. Contact details remain optional so existing accounts and private installations without mail delivery still work.

Each enabled external channel mirrors the events selected in the In the app column. The external message contains the app name and a link to the authenticated alerts screen. Names, groups and amounts stay in BoteSplit. Push works independently. Delivery is best effort. Provider failures do not roll back financial entries.

## Docker Compose

Keep credentials in the server's private `.env` file. The bundled Compose file passes these variables to the application. For an existing installation, also update its environment mapping, preserve the current volume and back up the database before upgrading. Recreate the service after changes. Never put secrets in frontend files.

| Channel | Environment | Setup |
| --- | --- | --- |
| Email | `RESEND_API_KEY`, `MAIL_FROM` | Optional: the administrator can set it in the app instead (see below). Use a verified sending domain in Resend. |
| Telegram | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_NAME` | Create a bot with BotFather. Use its username without @. Each user starts a private chat, supplies their numeric Telegram ID and enters the code received there. Group chat IDs are rejected. |
| SMS | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | Use a permitted SMS sender. Configure destination countries, provider spend controls and local consent requirements before enabling. Carrier fees and delivery restrictions vary. |

Without credentials the corresponding channel is shown as unavailable. Codes expire in ten minutes, work once and allow five attempts. Changing a contact clears its verification and disables delivery to the old address. Disconnect Telegram to replace a chat. Existing local emails require verification before automatic linking by email to an OIDC identity. An existing linked identity can still sign in.

To validate delivery, use your own test account, request and confirm a code, opt in, and trigger an enabled event from a second test account. Check that opting out stops messages. Automated tests use simulated providers.

## Confirm a phone number with WhatsApp

Optional and off by default. In Profile, a person taps Confirm phone, their WhatsApp opens with a one-time code already written, and they send it. A [WAHA](https://waha.devlike.pro) server linked to your number reports the message to BoteSplit, which saves the sender's number as verified. BoteSplit never sends WhatsApp messages and does not hold a WAHA key.

1. In Administration > Settings, save the number linked to WAHA. BoteSplit shows the webhook address and an HMAC key once.
2. In WAHA, add that webhook to the session for the `message` event with `hmac.key`. Updating a session replaces its whole configuration and restarts it: keep the existing webhooks in the request.

The webhook receives every incoming message of that session. BoteSplit checks the HMAC-SHA512 signature, looks for a valid code in private chats and discards everything else without storing or logging it. Prefer a number that is not used for private conversations. Codes last ten minutes and work once. Removing the setting and saving it again creates a new key.

This proves control of the WhatsApp account registered with that number, not possession of the SIM card. WAHA is not an official WhatsApp product and WhatsApp may block numbers that use it.

## Email from the administration panel

Administration > Settings > Email stores the email provider and the sender address without touching the server or restarting. Choose Resend (API key) or SMTP (server, port, username and password). SMTP always requires TLS with a valid certificate. The key or password is encrypted at rest with the installation key (`BOTESPLIT_SECRET_KEY` or `secret.key` in the data directory) and is never shown again. Values saved here take precedence over the environment variables. Removing them falls back to the environment. Changing the provider, SMTP server or username requires entering the key or password again.

For Gmail, use `smtp.gmail.com`, port 587, your full Gmail address as the username and an [app password](https://support.google.com/accounts/answer/185833), which requires 2-Step Verification. To send from another address, first add it in Gmail under Settings > Accounts > Send mail as. Otherwise Gmail replaces the sender with the account address. Gmail daily sending limits apply.

The test button sends a message to the address in the administrator's own profile.

## Password recovery

With password sign-in enabled and email configured, the sign-in form offers password recovery. A password account must already have a verified email. Adding or changing an email on a password account requires the current password. Email alert preferences do not affect recovery.

Enter the username and keep the dialog open while checking email. Each six-digit code belongs to one request, expires after ten minutes and permits five failed attempts. A maximum of three codes per account can be requested in fifteen minutes. The request returns the same response shape even for an unknown account or failed delivery. Check the server logs and Resend delivery status if messages do not arrive.

A successful reset invalidates all pending codes and signs out browser sessions. It does not remove passkeys or revoke assistant grants and personal tokens. Review these separately in Profile if an account may have been compromised. Passwordless accounts should use their existing sign-in provider.
