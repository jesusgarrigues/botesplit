# Changelog

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) · versioning: [SemVer](https://semver.org/).

## [Unreleased]

### Added
- **Communities:** gather groups of the same people; per-group currency (default: the currency of the country you are in), per-currency community settle-up, optional conversion with exchange rates entered by an administrator, community payments that never alter group balances.
- **Payments with several methods** (e.g. 3 cash + 10 Bizum + 3 transfer) and **households** (people who settle together are one payer).
- **MCP connector with OAuth 2.1** (discovery, dynamic client registration, PKCE S256, rotating refresh tokens) for ChatGPT, Claude, Grok…; write tools (`create_expense`, `record_settlement`, `record_community_payment`, `create_group`, `create_community`) are proposals confirmed in the app, with opt-in auto-apply per connection; *Assistant apps* in the profile.
- `list_communities`, `get_community_balances`, `list_payment_methods` MCP tools.
- **Receipts in the personal data export:** `GET /api/me/export.zip` returns the JSON together with the receipt images of your groups, and every expense names its receipt. *Download my data* in the profile now downloads that archive; `GET /api/me/export` still returns the JSON alone.

## [1.0.0] - 2026-12-21

### Added
- Groups; splitting equally / by shares / by percentage / by exact amounts; participants without an account.
- Common fund (deposits, withdrawals, expenses paid from the fund) integrated into balances and settle-up suggestions.
- **Settlements with date and payment method**, using the payment apps of the installation country (75 methods built in; the administrator can enable others and add custom ones).
- **Receipts:** attach a photo to an expense; read it on the device (self-hosted OCR), with an AI assistant over MCP (drafts a human confirms), or with an optional AI provider configured by the administrator.
- **24 languages** with automatic selection from the phone's language, a manual override, right-to-left support and per-recipient notification language.
- Offline mode: app and data cache, idempotent change queue, automatic sync and guided conflict resolution (including receipts captured offline).
- Registration and password sign-in, federated OIDC sign-in (PKCE) and WebAuthn passkeys (fingerprint / face).
- Installable PWA (iPhone and Android) with push alerts; optional alerts the administrator can enable.
- Administration area (all groups, users, settings, payment methods, AI receipt reading, providers, audit log).
- MCP server: read-only by default, with an opt-in `read_drafts` scope that can only create drafts, limited to user mode.
- Data export and account deletion (GDPR).
- Hardened multi-architecture Docker image; CI with CodeQL, Trivy and end-to-end tests.
