<div align="center">

# BoteSplit

**Split expenses and run a shared kitty — self-hosted, offline-first, in 24 languages.**
*Escote* (split the bill) + *bote* (the common fund): the two things this app does.

[![CI](https://github.com/jesusgarrigues/botesplit/actions/workflows/ci.yml/badge.svg)](https://github.com/jesusgarrigues/botesplit/actions/workflows/ci.yml)
[![CodeQL](https://github.com/jesusgarrigues/botesplit/actions/workflows/codeql.yml/badge.svg)](https://github.com/jesusgarrigues/botesplit/actions/workflows/codeql.yml)
[![Docker Hub](https://img.shields.io/docker/v/jesusgarrigues/botesplit?label=docker%20hub&sort=semver)](https://hub.docker.com/r/jesusgarrigues/botesplit)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)

</div>

## Features

- 👥 **Groups and splitting** — equally, by shares, by percentage or by exact amounts. Participants with or without an account (they link up later through an invitation).
- 💰 **Common fund (the kitty)** — deposits and withdrawals; expenses can be paid "from the fund", and the fund is part of balances and settle-up suggestions.
- 🤝 **Settling up** — record a payment with **date and method**: cash, bank transfer and the apps used in your country (Bizum, Swish, Pix, UPI, Venmo, Wero, MB WAY, M-Pesa… 75 built in). The administrator can enable others or add custom methods. → [docs/PAYMENT-METHODS.md](docs/PAYMENT-METHODS.md)
- 🧾 **Receipts** — attach a photo to an expense and read it **on the device** (self-hosted OCR, nothing leaves the phone), with an **AI assistant over MCP** (it proposes a *draft* you confirm), or with an optional **AI provider** the administrator configures. → [docs/RECEIPTS.md](docs/RECEIPTS.md)
- 🌍 **24 languages**, picked automatically from the phone's language and changeable at any time, including right-to-left scripts. → [docs/I18N.md](docs/I18N.md)
- 📴 **Offline for real** — add, edit and delete expenses, fund movements, payments and receipts without a connection; everything syncs by itself, without duplicates and with guided conflict resolution. → [docs/OFFLINE.md](docs/OFFLINE.md)
- 🔐 **Sign-in** — username and password with registration, **federated sign-in** (any OpenID Connect provider, several at once) and **fingerprint / Face ID** through passkeys (WebAuthn).
- 📲 **PWA** — installs on iPhone and Android, with push alerts.
- 👤 **Profile and alerts** — choose in-app and push preferences by event. Verified email, Telegram and SMS destinations can receive private reminders. See [provider setup](docs/ALERTS.md).
- 🛠️ **Administration** — the administrator sees **all** groups (read-only, plus deletion), manages users, settings, payment methods, federated providers, AI receipt reading and an **audit log**. In user mode they only see their own groups.
- 🏘️ **Communities** — gather groups of the same people; each group has its own currency (default: where you are now); per-currency settle-up with optional exchange rates — see [docs/COMMUNITIES.md](docs/COMMUNITIES.md)
- **Individual debts** — record an advance or a gift for another member. Creditors can forgive all or part of a suggested transfer without recording cash.
- 👫 **Pay for several people** — households settle as one payer, and a payment can combine several methods (3 cash + 10 Bizum…)
- 🤖 **AI assistants (MCP + OAuth)** — connect ChatGPT, Claude, Grok… as a connector; it reads and *proposes* changes you confirm (or auto-apply, opt-in). It never reaches the administration area.
- 🔒 **Privacy (GDPR)** — download your data and delete your account from the profile.

## Quick start (Docker)

```bash
curl -O https://raw.githubusercontent.com/jesusgarrigues/botesplit/main/docker-compose.yml
curl -o .env https://raw.githubusercontent.com/jesusgarrigues/botesplit/main/.env.example   # edit APP_URL
docker compose up -d
```

Open the public URL and create the first user: they become the administrator.

> **HTTPS is mandatory.** Browsers only allow passkeys, push notifications and installation over HTTPS. Put BoteSplit behind a reverse proxy (Caddy, Traefik, nginx, Pangolin, Cloudflare Tunnel…) and set `APP_URL=https://your-domain`. Passkeys are bound to that domain: don't change it later.

```
botesplit.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

The image is published on **Docker Hub** (`jesusgarrigues/botesplit`) and **GHCR** (`ghcr.io/jesusgarrigues/botesplit`) for `linux/amd64` and `linux/arm64` (Raspberry Pi included), with an SBOM and provenance attestation. Tags: `latest`, `1`, `1.2`, `1.2.3`. Pin a specific version in production.

### Environment variables

| Variable | Description | Default |
|---|---|---|
| `APP_URL` | Public HTTPS URL (**required**) | — |
| `TRUST_PROXY` | Trust `X-Forwarded-*` (only behind a trusted proxy) | `false` (`true` in the compose file) |
| `ADMIN_USER` / `ADMIN_PASSWORD` | Create the initial administrator if the database is empty | — |
| `VAPID_SUBJECT` | Contact for push alerts (`mailto:…`) | `mailto:admin@example.invalid` |
| `BOTESPLIT_SECRET_KEY` | Secret-encryption key, 32 bytes base64 | generated in `/data` |
| `PUSH_HOSTS` | Allowed push services (anti-SSRF) | FCM, Mozilla, Apple, Windows |
| `RECEIPT_MAX_BYTES` | Maximum receipt image size | `6291456` |
| `PORT`, `DATA_DIR`, `LOG_LEVEL` | Port, data folder and log level | `3000`, `/data`, `info` |

### Backups and upgrades

Everything lives in a SQLite database and a `receipts/` folder in the `/data` volume (plus `secret.key` if you don't set `BOTESPLIT_SECRET_KEY`: **keep it with the backup**).

```bash
stamp=botesplit-$(date +%Y%m%d-%H%M%S)
docker compose exec botesplit node src/backup.js create "/data/$stamp" &&
docker compose cp "botesplit:/data/$stamp" "./$stamp" &&
node src/backup.js verify "./$stamp"
```

The last check runs on the host with Node 22.13+ from this repository. Creation also verifies SQLite integrity, foreign keys and each receipt against its stored SHA-256. The command refuses an existing destination. Allow space for a full copy. Move the verified copy to encrypted storage and remove the staging directory from the volume after verification. The copy contains private data and may include the local secret key. Keep an externally configured key separately.

To restore, stop the service and copy the verified database, receipts and local key (if present) to a **fresh** volume owned by the container user. Configure the original external key if used. Start with the same image version and check sign-in and receipt access before switching traffic. Keep the original volume for rollback.

Upgrade with `docker compose pull && docker compose up -d`. Database migrations run on their own, transactionally.

## Federated sign-in (OIDC)

**Administration → Federated sign-in → Add provider.** In your provider create a client with the redirect URL `https://your-domain/auth/oidc/<identifier>/callback`. It always uses *authorization code* + **PKCE** + `state` + `nonce`, and only trusts **verified** emails when linking accounts. If you disable passwords there must be an active provider first.

## Connecting an AI assistant

Add `https://your-domain/mcp` as a custom **connector (MCP)** in ChatGPT, Claude, Grok… — it sends you to BoteSplit to sign in and allow it (OAuth 2.1 + PKCE; no API key, no password shared). Everything it proposes (expenses, payments, groups, communities, receipts it read) waits for your confirmation unless you enable auto-apply for that connection. Personal access tokens remain available for advanced use. Details: [docs/MCP.md](docs/MCP.md).

## Development

```bash
npm install
npm run vendor:ocr        # copies the self-hosted OCR engine and language models into public/vendor
npm start                 # http://localhost:3000, data in ./data
npm test                  # unit + API tests (no network, no browser)
npm run test:e2e          # Chrome end-to-end: offline, conflicts, receipts, MCP, passkeys, OIDC, languages, accessibility
npm run i18n:extract      # rebuild shared/locales/en.json from the source
npm run i18n:check        # every language complete, placeholders intact
npm run lint
```

Requires Node ≥ 22.5 (uses `node:sqlite`; no native dependencies). E2E tests use Chrome/Chromium (`CHROME_PATH`).
Architecture → [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · Standards → [docs/STANDARDS.md](docs/STANDARDS.md) · Security → [SECURITY.md](SECURITY.md) · Contributing → [CONTRIBUTING.md](CONTRIBUTING.md)

## License

[AGPL-3.0-or-later](LICENSE). If you offer a modified BoteSplit as a service, you must publish your changes.

See [Recurring expenses and savings](docs/RECURRING.md) for scheduling and fund goals.
