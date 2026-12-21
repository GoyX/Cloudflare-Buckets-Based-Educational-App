# Security & Securability Assessment — OHS Academy v3 (hardening of the "performance-update" codebase)

**Assessed:** 2026-12-02 · **Target:** `Cloudflare-Buckets-Based-Educational-App-performance-update.zip` (your current codebase)
**Relationship to the earlier report:** an earlier pass reviewed the *older* archive by mistake. That report's findings were **re-tested against this codebase one by one** (§2); several were already fixed by you and are credited as such. Nothing from the old report is carried over unverified.
**Skills applied:** all skills in both supplied packs. Applicability is unchanged from the earlier pass: the 7 AI/agent skills and `mobile-code-review` have no attack surface here (no LLM/agent/MCP/mobile code — re-checked on this codebase), `iac-security-review` applied to the R2 scripts/env only (no Terraform/K8s/CFN exist). Everything else was applied: performance, securability-engineering, securability-engineering-review (§4), security-guidance (ASVS IDs verified against the pack), code-review-security, web-security-review, api-security-review, sca-audit, secrets-scan, prd-securability-enhancement (`SECURITY-REQUIREMENTS.md`).
**Bias disclosure:** the same engineer reviewed and fixed the code; v3 scores are self-assessed.

## 1. Summary

| | Your new code (before) | v3 (after) |
|---|---|---|
| SSEM overall | **5.01 — Poor** | **7.28 — Adequate** |
| Checklist (50) | 12 / 50 | 42 / 50 |
| Known-vulnerable deps | 17 (5 critical) — lockfile unchanged | 0 in production tree (2 moderate, dev-only) |
| Tests | 0 | **52** (unit, HTTP integration, security regression, feature, performance, upload) |
| Reset-password account takeover | **Not vulnerable** (verified by exploit — you fixed it) | Not vulnerable (regression-tested) |
| CSRF / CSP / fail-closed auth / template exposure | open | closed |

**Credit where due.** Your changes since the older version fixed the critical takeover (constant-time token compare, single use, session revocation), added per-account/IP rate limiting, a session-validation cache, a safe support center (strict input typing/limits, escaped rendering), change-password with current-password check, and removed an XSS sink. I kept all of that and built on it rather than replacing it.

## 2. Status of each earlier finding against YOUR new code

*Evidence column: "**exploit**" = my attack script was run against your unmodified code; "**code**" = read in source; "**test**" = reproduced by a test.*

| ID | Finding | In your new code | Evidence | v3 |
|---|---|---|---|---|
| 001 | Reset token never verified → takeover | **Fixed by you** | exploit: `password now equals attacker's choice? no` (same script succeeds on the old code) | kept; token upgraded (see 010) |
| 002 | `/smtp-test` | Mitigated (admin-only) | code | **Removed** + `nodemailer` dep dropped |
| 003 | Vulnerable dependencies | **Open** — 17 advisories, lockfile unchanged (`multer@1`, `mongoose`, `proxy-addr`…) | `npm audit` | Express 4.22.3, Mongoose 7.8.14, Multer 2.5, bcrypt 6, morgan/nodemailer removed → **0 prod** |
| 004 | No anti-automation | **Mostly fixed by you** (own limiter: login per ip+email, signup, mail, support, change-password) | code | kept; added global per-IP cap, admin-API and beacon caps; see N-1 for the remaining gap |
| 005 | Unpinned third-party scripts | **Open** — jsDelivr player (floating version; `…/cdn/video.js` doesn't exist in any stable release, verified on the registry: `latest`=10.7.1 has no `cdn/`), Google Fonts, jQuery CDN | code + registry | all self-hosted & pinned; SHA-256 manifest verified by test; **0 third-party origins** |
| 006 | Auth fails open | **Open** — code literally logs `failing open` | code | fail-closed (503 / anonymous) — test |
| 007 | Security headers / CSP | Partial (basic headers only; no CSP) | code | CSP `script-src 'self'`, HSTS, nosniff, frame-ancestors, COOP/CORP, Permissions-Policy — test |
| 008 | CSRF | **Open** (SameSite=Lax only; 21 POST forms) | code | token + Fetch-Metadata on all 21 forms; logout POST-only — test |
| 009 | JS-context XSS in confirm handler | **Fixed by you** (`data-confirm`) | code | also removed the remaining 3 inline handlers + 4 inline scripts (needed for CSP) |
| 010 | Token design (bcrypt-hash-as-token stored in plaintext, `Math.random`, URL/log leakage) | **Open** | code | 256-bit random token, only SHA-256 stored, atomic consume; `Math.random` removed; access log uses route templates; `serverLog` redacts token paths. *Route shape kept (`/reset-password/:email/:otp`) for compatibility; page is `no-store` + `no-referrer`* |
| 011 | Sessions not revoked on reset | **Fixed by you** | code | kept |
| 012 | Templates downloadable | **Open** (`public/views`) | test: `GET /views/login.ejs` | moved to `src/views`; 404 — test |
| 013 | Unhandled async crash | Partial (most handlers have try/catch) | code | every route wrapped; central handler; process hooks |
| 014 | Enumeration | **Open** at login (verification state shown before password; no bcrypt for unknown e-mail) | code | fixed — one bcrypt on every path; state shown only after correct password. *Signup still says "already registered" (your UX choice, ASVS L3 — see R-2)* |
| 015 | Upload handling | **Open** (`multer@1`, client MIME) | code | decode with `sharp`, pixel cap, EXIF stripped, WebP variants, limits, cleanup — 7 tests |
| 016 | Referer in error link | **Open** | code | `safeBack()` |
| 017 | Admin integrity (counter drift, unscoped revoke, thumbnail leak) | **Open** (all three confirmed in code) | code | fixed — tests |
| 018 | Repo hygiene | **Open** (`.gitignore` anchoring, no `.env.example`) | code | fixed; CI + Dependabot added |

## 3. New findings (features added since the older version)

| ID | Sev. | Finding | Status |
|---|---|---|---|
| N-1 | MED | **Forgot-password throttle was an enumeration oracle**: after 3 requests a *registered* address got "wait 10 minutes", unknown addresses kept the neutral message (reproduced: 5 requests each). CWE-204 · ASVS 6.3.8 | **Fixed** (throttle applied to every address; same neutral reply) + test |
| N-2 | LOW | `serverLog` copies request lines into support tickets; failed `/reset-password/<email>/<token>` and `/verify/<id>/<token>` lines kept the **token** (only e-mails were masked). Admin-only exposure. CWE-532 | **Fixed** (path redaction) + test |
| N-3 | LOW | Anonymous `POST /support` writes to MongoDB with no retention. Rate-limited per IP, so a distributed sender can still grow the collection | **Open** — add a TTL or retention job (R-4) |
| N-4 | LOW | Ticket diagnostics bucket by IP: on shared/CGNAT IPs a ticket can include other students' request lines (paths/status only). Admin-only | **Open** (R-5), by design of the feature |
| N-5 | LOW | `/verify/:id` "resend" flow reveals a user's ObjectId on the expired-link page and lets an unauthenticated caller trigger a mail to any known id (capped 3/10 min per user) | **Open** (R-6) |
| N-6 | INFO | Support catalog, ticket views, app-status banner and change-password were reviewed and are sound: strict typing/length caps, allow-listed page/issue keys, escaped output (the only `<%-` are static strings or a `<`-escaped JSON constant), admin-only inbox/status/delete (tested incl. hostile `<script>` ticket text) | — |
| N-7 | INFO | The Tailwind/FlyonUI pipeline (`styles/input.css`, `build.css`) is no longer linked by any page; harmless, but its `@source` paths and the related build dependencies are dead weight | Noted |

## 4. SSEM (FIASSE v1.0.4) — scores with arithmetic

**Scope/sampling:** whole app; read: every changed controller/util/model/view, all new modules, client scripts (sinks scanned). Not read line-by-line: vendored player, fonts, `flyonui.js`. **Limitation:** no live MongoDB/R2/Resend/browser — scores held conservatively.

| Attribute | Before | v3 | Anchor |
|---|---|---|---|
| Analyzability | 6.5 | 7 | Well-commented, consistent helpers; auth controller ~700 lines and repeated `connectDB` blocks remain |
| Modifiability | 6 | 7 | `app.js` still opened ports at import (now guarded); config scattered → `config/`; mail/R2 seams added |
| Testability | 2 | 6.5 | none → 52 tests via real HTTP; fake Mongoose, no live-DB job |
| Observability | 5 | 7.5 | `serverLog`/tickets were a strong start; added request ids, structured logs, audit events, vitals; `console.*` remains in controllers |
| Confidentiality | 5 | 8 | hash-at-rest tokens, `password select:false`, CSP, redaction, templates not served |
| Accountability | 3 | 6.5 | audit events (auth/admin) now exist; stdout only, not tamper-evident |
| Authenticity | 6 | 7.5 | pinned HS256, uniform login timing, policy; no MFA; limiter is per-process |
| Availability | 5.5 | 7 | body/field/pixel limits, global caps, graceful shutdown (yours); in-memory limits |
| Integrity | 5.5 | 8 | counter/revoke/upload/id fixes; DB layer unverified live |
| Resilience | 5.5 | 7.5 | fail-closed, central handler, process hooks |

- **Before:** Maint (6.5 + 6 + 2 + 5)/4 = **4.875** · Trust (5 + 3 + 6)/3 = **4.667** · Reliab (5.5 + 5.5 + 5.5)/3 = **5.50** → overall **5.01 (Poor)**
- **v3:** Maint (7 + 7 + 6.5 + 7.5)/4 = **7.00** · Trust (8 + 6.5 + 7.5)/3 = **7.33** · Reliab (7 + 8 + 7.5)/3 = **7.50** → overall **7.28 (Adequate)**

**Checklist (50)** — items as in the earlier report; pass counts before → after: Analyzability 1→3 · Modifiability 0→4 · Testability 0→4 · Observability 2→4 · Confidentiality 1→5 · Accountability 0→4 · Authenticity 2→4 · Availability 3→4 · Integrity 1→5 · Resilience 2→5 = **12 → 42 / 50**. Remaining failures: data-access layer, live-DB tests, metrics/alerting, tamper-evident audit store, MFA, cross-instance limits, long controllers/duplicated `connectDB`, misnamed `nodemailer.js`.

## 5. Residual risks (decisions for you)

| ID | Item |
|---|---|
| R-1 | No MFA (ASVS 6.3.x); bcrypt not Argon2id; no breached-password lookup (6.2.12, external call) |
| R-2 | Signup says "e-mail already registered" (6.3.8, L3) — kept deliberately for UX; make neutral if you need L3 |
| R-3 | Auth cookie `toJtkn` lacks `__Host-`/`__Secure-` prefix (ASVS 3.3.1); renaming signs everyone out. Per-process limiter + session cache; use Redis/edge rules if you run >1 instance. `style-src 'unsafe-inline'` (88 inline `style=` attributes + player/runtime styles) |
| R-4 | Support tickets have no retention (N-3): add a TTL index or a periodic purge |
| R-5 | IP-bucketed ticket diagnostics on shared IPs (N-4) |
| R-6 | Expired-verify page exposes `_id` (N-5): switch resend to an e-mail form |
| R-7 | Orphaned encrypted video objects stay in R2 after delete (irreversible deletes are out-of-band) |
| R-8 | Audit events go to stdout: ship to an append-only store and alert on `auth.login_failed` bursts, `csrf.rejected`, `ratelimit.exceeded` |
| R-9 | Tests use in-memory fakes: add a CI job with a real `mongo:7` container and an R2 stand-in (MinIO) |
| R-10 | jQuery 3.7.1 is vendored for the admin add-course page only (extracted verbatim to keep behaviour); port to vanilla JS when convenient |

## 6. Limitations
Not run against live MongoDB, R2, Resend, or in a browser (none available in the sandbox). CSP, the self-hosted player, fonts and the admin page scripts are therefore **verified by static analysis and HTTP-level tests only**. Use `CSP_REPORT_ONLY=true` for the first deploy and the smoke checklist in `MIGRATION-v3.md`.
