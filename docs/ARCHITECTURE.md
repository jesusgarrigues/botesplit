# Architecture

One Node.js application (no build step) with embedded SQLite. Built to self-host in a small container: one instance, one volume.

```
botesplit/
├─ shared/                 Pure code, identical on server and browser
│  ├─ finance.js           Splitting, balances, settle-up suggestions
│  ├─ i18n.js              Language registry, negotiation, translator (plural rules)
│  ├─ payment-methods.js   Payment-method catalogue by country
│  ├─ receipt-parse.js     Multilingual receipt-text parser (merchant, date, total)
│  ├─ countries.js         ISO 3166-1 codes
│  └─ locales/*.json       One catalog per language (English source text = key)
├─ src/
│  ├─ config.js            Environment configuration (the only place that reads process.env)
│  ├─ app.js               Assembles Fastify: headers, CSP, rate limits, routes, static files, versioned /sw.js
│  ├─ server.js            Startup, periodic jobs, graceful shutdown
│  ├─ db/                  SQLite connection + versioned migrations (migrations/NNN_*.sql, PRAGMA user_version)
│  ├─ lib/                 crypto (scrypt, AES-GCM), HTTP errors, validation (zod), server-side i18n
│  ├─ services/            Business rules: auth/sessions, groups, ledger, sync, receipts, drafts, ai, notify, accounts, audit
│  ├─ routes/              Thin HTTP layer per domain: auth, passkeys, oidc, me, groups, receipts, admin, mcp
│  └─ mcp/tools.js         MCP tools
├─ public/                 PWA without a build: ES modules, IndexedDB, Service Worker
│  ├─ store.js idb.js      Data layer: cache, outbox, sync
│  ├─ i18n.js              Browser i18n (language choice, catalogs, formatting)
│  ├─ receipts.js          Image preparation, local OCR, optional AI reading
│  └─ views/ …             Views
├─ scripts/                i18n extraction/verification, OCR asset vendoring
└─ test/                   unit · api (app.inject) · e2e (real Chrome)
```

## Principles

1. **Thin routes, rules in services.** A route validates input (zod), calls a service and replies. Permissions are checked in the service, never only in the UI.
2. **A single write path for the ledger.** Expenses, fund and payments are written only through `POST /api/sync` (idempotent operations with a `client_id`). Online and offline use the same path: less surface, same behaviour.
3. **Shared pure logic.** `shared/finance.js` has no dependencies: the client recomputes balances offline with the same code as the server. It has property tests (splits always add up to exactly the total; balances always sum to zero).
4. **Money as integer cents.** Never floating point.
5. **Evolving schema.** A schema change is a new migration `NNN_description.sql`; a published one is never edited.
6. **Natural-key i18n.** The English source text is the translation key, so an untranslated string simply shows in English. `npm run i18n:extract` builds the English catalog from the source and a test keeps every language complete.
7. **No build, few dependencies.** Each dependency is attack surface and maintenance. Runtime: fastify (+helmet, rate-limit, static), zod, openid-client, @simplewebauthn/server, web-push. The OCR engine (tesseract.js) is a build-time asset copied into `public/vendor`.

## Data model (summary)

`users` ─< `members` >─ `groups`; `expenses` ─< `shares`; `pool_moves`; `settlements` (with `method`); `receipts` (files in `DATA_DIR/receipts`); `expense_drafts`. A **member** may have no account (`user_id` null) and link later. The **common fund** is modelled as one more participant: the fund balance is `deposits − withdrawals − expenses paid from the fund`, and the members' balances always sum to the fund balance.
Communities: `communities` ─< `community_people` (households), `community_rates`, `community_settlements` (+ parts); `groups.community_id`, `members.person_id`. Payments split by method: `settlement_parts`. Assistants: `oauth_clients`, `oauth_grants` (auto_apply), `oauth_codes`, `oauth_tokens` (hashes only), `pending_actions`.
Others: `sessions`, `passkeys`, `oidc_providers` (secret encrypted), `identities`, `api_tokens` (hash only, with scope), `notifications`, `push_subs`, `client_ops` (idempotency), `audit_log`.

## Flow of a write

```
client ── mutate(op) ──► outbox (IndexedDB) ──► POST /api/sync ──► services/sync ──► services/ledger ──► SQLite
                              ▲ offline: stays queued                │ client_ops (stored result → idempotent)
                              └── reply: ok | conflict | error ◄─────┘
```

## Decisions and known limits

- **SQLite, one instance.** Operational simplicity. No horizontal scaling; rate limits and sign-in lockouts live in memory (they reset with the process).
- **`node:sqlite`** (Node ≥ 22.5) instead of a native addon: no compilation, small images, trivial multi-arch. It is flagged experimental in Node 22; it is isolated in `src/db/index.js`.
- **No pagination** on `/api/groups/:id/data`: a group with tens of thousands of expenses would be slow.
- **OCR languages.** The image ships models for all 24 interface languages; others can be dropped into `DATA_DIR/ocr/lang`.
- Every significant new decision should be recorded as a short ADR in `docs/adr/`.
