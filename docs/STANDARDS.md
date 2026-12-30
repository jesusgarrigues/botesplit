# Standards applied

BoteSplit is designed against public standards, and whatever can be checked automatically is checked in CI. At the end there is an honest list of what is **not** covered yet (each item is an open issue).

## Security

References: [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/) (target: level 2), OWASP Top 10 (2021), OWASP Cheat Sheets, NIST SP 800-63B, RFC 9700 (OAuth 2.0 Security BCP), WebAuthn, CIS Docker Benchmark, GDPR.

| Risk / control | Implementation | Verified by |
|---|---|---|
| **A01 Access control** | Permissions in services, not the UI. Non-members get 404 (the group's existence is not revealed). The administration area is separate; MCP can never reach it. Receipts are only served to members of their group | `ledger.test.js` (isolation, IDOR, roles), `admin-mcp.test.js`, `features.test.js` |
| **A02 Cryptography** | scrypt N=2¹⁵ r=8 p=3 (OWASP cheat sheet) with embedded parameters and automatic re-hash; AES-256-GCM for OIDC and AI-provider secrets; tokens and sessions stored only as SHA-256; Node's `crypto`, nothing homemade | `security.test.js`, `admin-mcp.test.js`, `features.test.js` |
| **A03 Injection / XSS** | SQL always parameterised; zod schemas on every input; the UI escapes all dynamic data; **CSP** `script-src 'self'` (no inline scripts; `'wasm-unsafe-eval'` only to compile the OCR WebAssembly, which does **not** allow `eval()`), `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'none'`; user-uploaded images are served sandboxed | `security.test.js`, E2E without console errors |
| **A04 Insecure design** | One idempotent, optimistic-versioned write path; size and count limits; AI output validated and only pre-fills a form; MCP can only create *drafts* that a human confirms; threat model below | `ledger.test.js`, `features.test.js` |
| **A05 Misconfiguration** | Helmet headers, HSTS on HTTPS, `Permissions-Policy`, `Referrer-Policy: no-referrer`, `no-store` on the API; container non-root, `read_only`, `cap_drop: ALL`, `no-new-privileges`; port bound to `127.0.0.1` by default; npm removed from the runtime image | `security.test.js`; Trivy and a hardened-boot check in CI |
| **A06 Vulnerable components** | Few dependencies, `package-lock.json`, `npm ci`, Dependabot, `npm audit`, Trivy on the image, SBOM on every release | CI |
| **A07 Authentication** | NIST 800-63B policy (≥10 chars, no composition rules, common-password list, ≤128); same error and same cost whether or not the user exists; limits per IP+user and per route; **WebAuthn with mandatory user verification** (phishing-resistant); OIDC with PKCE+`state`+`nonce`, verified emails only | `security.test.js`, E2E passkeys and OIDC |
| **Sessions** | `HttpOnly`, `SameSite=Lax`, `Secure` and `__Host-` prefix on HTTPS; 256-bit random token; absolute (30 d) and idle (14 d) expiry; list and revoke sessions; changing the password signs out the others | `security.test.js` |
| **CSRF** | Custom header + `Sec-Fetch-Site` + `Origin` consistent with the host + `SameSite` | `security.test.js` |
| **A08 Integrity** | Image with provenance attestation and SBOM; Service Worker versioned by content hash (no mixed versions); GitHub Actions pinned by commit SHA | CI |
| **A09 Logging** | In-app audit (failed sign-ins, password changes, tokens, admin actions); logs **redact** cookies and authorization headers | `admin-mcp.test.js` |
| **A10 SSRF** | The push endpoint is client-supplied: HTTPS only, no credentials, port 443, known push hosts (`PUSH_HOSTS`). The AI-provider URL is admin-set but must be HTTPS and non-private unless explicitly allowed; redirects are refused | `security.test.js`, `features.test.js` |
| **MCP / OAuth** | OAuth 2.1 (PKCE S256 only, exact redirect match, rotating refresh tokens with reuse detection, hashes only); every assistant write is a proposal a human confirms unless auto-apply was granted (revocable); personal tokens read-only by default; personal token with expiry; only the owner's groups; never cookies; rate-limited; instructions warn about *prompt injection* | `admin-mcp.test.js`, `features.test.js` |
| **File uploads** | Type decided from magic bytes (JPEG/PNG/WebP), size cap, per-user cap, stored outside the web root with mode 0600, served with `sandbox` CSP and `nosniff`, purged when orphaned | `features.test.js` |
| **Rate limiting** | Per-IP on the API and auth routes; static files are never throttled. The per-key attempt counters behind `throttle()` are stored in SQLite with an expiry, so they survive a restart; they are keyed per IP **and** account, so one address cannot lock an account for everyone | `security.test.js`, `ratelimit.test.js` |
| **Privacy (GDPR)** | Export my data (art. 15/20); delete account (art. 17) with anonymisation; minimisation (no analytics, no third parties by default); audit retention 180 days; the optional AI provider is off by default and clearly warned about | `admin-mcp.test.js` |

### Threat model (summary)

| Asset | Threat | Mitigation |
|---|---|---|
| Accounts | Brute force / credential stuffing | Limits, password policy, passkeys, audit |
| Other groups' data | IDOR, privilege escalation | Uniform 404, checks in services, isolation tests |
| Session | Theft via XSS / CSRF | Strict CSP, `HttpOnly`, layered CSRF |
| MCP tokens | Leak | Hash only in DB, read-only default, expiry, revocable |
| Expense ledger via an assistant | Prompt injection through a receipt | Drafts need human confirmation; assistant told to treat text as data |
| Provider secrets | Database theft | AES-GCM with a key outside the DB (`BOTESPLIT_SECRET_KEY`) |
| Lost device | Reading the offline copy | Wiped on sign-out; session revocable (it does not wipe a remote device, see limits) |
| Server | SSRF via push / OIDC / AI provider | Allow-lists, private-network blocking |
| Supply chain | Compromised dependency or action | Lockfile, `npm ci --ignore-scripts`, Dependabot, SBOM, Trivy, SHA-pinned actions |

## Usability and accessibility

References: **WCAG 2.2 level AA**, Nielsen's heuristics, Apple HIG / Material (touch targets), PWA installability criteria, Unicode CLDR (plurals).

| Principle | Application |
|---|---|
| Perceivable | AA contrast (fixed after the first audit), colour is never the only cue (balances carry a sign and a "you are owed / you owe" word), `prefers-color-scheme` and dark mode, `forced-colors`, scalable text, in-text links underlined |
| Operable | Everything by keyboard; skip link; visible focus (3 px); dialogs trap focus, close on `Esc` and return focus; arrow-key tabs (mirrored in RTL); touch targets ≥ 44 px (≥ 36 px on small buttons, above WCAG 2.2's 24 px minimum); `prefers-reduced-motion` |
| Understandable | `lang` and `dir` set per language, labels associated with every field, errors shown in the form with `role="alert"`, confirmation before destructive actions, live hints (percentage/exact sums) |
| Robust | Semantic HTML (`header`, `main`, `nav`), ARIA only where needed, live regions |
| International | 24 languages, auto-detected, right-to-left layout (logical CSS properties), locale-aware numbers/dates/currencies, CLDR plural rules, no text baked into images |
| Visibility of status (Nielsen 1) | Persistent connection bar: offline / syncing / needs review; "⏳ pending" on each unsynced item |
| Error prevention (Nielsen 5) | Validation as you type and on the server; conflicts are never resolved silently; receipt results only pre-fill a form |
| Mobile first | Thumb-friendly layout (primary action fixed at the bottom), installable PWA, numeric keyboard (`inputmode="decimal"`), camera capture for receipts |

**Verification:** `axe-core` (WCAG 2.0/2.1/2.2 A and AA rules) runs in the E2E tests over **~20 screens and states** (sign-up, groups, every tab, dialogs, offline with pending changes, conflicts, receipts, drafts, profile, all 8 administration tabs, alerts) and in Arabic (RTL) and Japanese. Its audits found real issues that were fixed (contrast, checkbox labels, a scroll region, links distinguished only by colour).

## Engineering and operations

| Practice | Application |
|---|---|
| [Twelve-Factor](https://12factor.net) | Configuration only through the environment, logs to stdout, disposable processes with graceful shutdown, dev/prod parity (same image) |
| Semver + Conventional Commits | `feat:`, `fix:`, `docs:`…; `vX.Y.Z` tags publish the image; [CHANGELOG](../CHANGELOG.md) |
| Test pyramid | Unit (pure logic, with property tests) → API without network (`app.inject`) → E2E with a real browser |
| Static quality | ESLint (incl. `eqeqeq`, `no-eval`), CodeQL |
| Data | Versioned transactional migrations, foreign keys on, `CHECK` on amounts, amounts in integer cents |
| Images | Multi-stage, multi-arch, OCI labels, `HEALTHCHECK`, `tini` as init, SBOM and provenance |
| Dependencies | Minimal and justified; no build step |

## What is NOT covered yet (honest list)

Each item has an open issue in the repository.

- **Translations** are machine-generated and not yet reviewed by native speakers.
- **Accessibility**: axe detects only part of the problems; a manual pass with VoiceOver/TalkBack/NVDA is pending.
- **Real devices**: push, Face ID and installation have not been tested on physical iPhones/Androids.
- **Second factor** for password-only accounts (TOTP). Passkeys are already phishing-resistant.
- **Argon2id** (Node 24 ships it); today scrypt with OWASP parameters.
- **CSP `style-src 'unsafe-inline'`** because of inline styles in the UI (scripts are blocked).
- **Encrypting the offline copy** on the device (IndexedDB is unencrypted).
- **Email** (password recovery, alerts): there is no SMTP; an administrator can reset passwords.
- **OCR for non-Latin scripts** is not bundled in the image (drop models into `DATA_DIR/ocr/lang`); the AI provider and MCP assistants handle any language.
- **Receipts in the JSON data export** and in the backup command (copy the `receipts/` folder).
- **Load testing** and pagination for very large groups.
