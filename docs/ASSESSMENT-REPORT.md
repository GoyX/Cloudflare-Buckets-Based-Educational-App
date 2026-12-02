# Security & Securability Assessment — OHS Academy (v1 → v2)

**Application:** Cloudflare-Buckets-Based Educational App (Node 20+/Express 4, MongoDB/Mongoose 7, Cloudflare R2, EJS, Tailwind/FlyonUI, HLS video with AES-128)
**Assessed:** 2026-12-02 · **Method:** static review of 100 % of first-party source + dynamic tests of the real Express app over HTTP against in-memory fakes (see *Limitations*)
**Skills applied:** every skill in the two supplied packs — see §1 for how each applied (or why not).

> **Bias disclosure.** The same engineer reviewed v1 and wrote v2. Scores for v2 are therefore self-assessed; treat §3 as a baseline for an independent re-score, not a certification.

---

## 1. Skill coverage (all skills were run; applicability decided from evidence)

| # | Skill | Applied? | What was done / evidence |
|---|-------|----------|--------------------------|
| 1 | `performance` (web-performance-optimization) | **Yes** | Asset audit, compression, HTTP caching, image pipeline, service worker, Web Vitals RUM → `PERFORMANCE-REPORT.md` |
| 2 | `securability-engineering` (design/coding guidance) | **Yes** | Applied while writing v2: app factory (no import-time side effects), validated config, trust-boundary validation, derived authorization, structured audit logging, bounded resources |
| 3 | `securability-engineering-review` (SSEM) | **Yes** | §3 scorecard before/after, 3-part format, 50-item checklist |
| 4 | `prd-securability-enhancement` | **Yes** (adapted) | No PRD exists, so requirements were *derived from the shipped feature set* → `SECURITY-REQUIREMENTS.md` (ASVS L2 mapped, test-linked) |
| 5 | `security-guidance` (ASVS index) | **Yes** | Every ASVS ID cited here was looked up in `data/asvs/*` and verified (note: the pack's README chapter table is stale; section files use real ASVS 5.0 numbering and were used) |
| 6 | `code-review-security` | **Yes** | §4 findings (injection, authz, crypto, logging, error handling) |
| 7 | `web-security-review` (OWASP Top 10) | **Yes** | §5 matrix |
| 8 | `api-security-review` (OWASP API Top 10) | **Yes** | §6 matrix — JSON/media endpoints: `/admin/videos/upload-urls`, `/stream/*`, `/api/vitals`, `/csp-report`, `/healthz` |
| 9 | `sca-audit` | **Yes** | §7 — `npm audit` (the only scanner reachable in the sandbox; OSV/Trivy unavailable) |
| 10 | `secrets-scan` | **Yes** | §8 — `detect-secrets` + manual token patterns + preventive-control review |
| 11 | `iac-security-review` | **Partially** | No Terraform/CloudFormation/K8s/Docker exist. The R2 bucket configuration scripts (`set-r2-cors.js`, `r2-diagnose.js`) and `.env` handling were reviewed as infrastructure-as-code (§9). No IaC was invented. |
| 12 | `mobile-code-review` | **N/A** | No native mobile code. The PWA manifest/service worker were reviewed under the web skills. |
| 13–19 | `agent-security-audit`, `agentic-ai-risk-assess`, `ai-security-verification`, `llm-risk-assess`, `mcp-server-review`, `prompt-injection-test`, `multi-agentic-threat-model` | **N/A — verified, not assumed** | Scan of `package-lock.json` (286 pkgs) for LLM/agent/MCP/vector-DB SDKs: none. Source/config grep for LLM, prompt, embedding, MCP, agent configs (`CLAUDE.md`, `.mcp.json`, `AGENTS.md`, `.cursorrules`): none (only hit was `https.Agent`). These skills assess LLM/agent components; there is no such attack surface, so no findings were fabricated. |

---

## 2. Executive summary

| | v1 (as received) | v2 (this delivery) |
|---|---|---|
| **SSEM overall** | **3.78 / 10 — Poor** | **7.57 / 10 — Adequate** (self-scored) |
| Checklist (50 items) | 7 / 50 (14 %) | 44 / 50 (88 %) |
| Known-vulnerable dependencies | 17 (5 critical, 7 high, 5 moderate) | 0 in production tree; 2 moderate dev-only (`nodemon→minimatch`) |
| Automated tests | 0 | 76 (unit, HTTP integration, security regression, performance) |
| Exploitable unauthenticated account takeover | **Yes (proven)** | No (regression-tested) |

**The one thing to know:** in v1, `POST /reset-password/:email/:otp` never compared the OTP. An attacker who knew only a user's e-mail (including an **admin's**) could request a reset and then set any password. This was reproduced against your original code (`tests/poc/baseline-reset-takeover.js` → *"ACCOUNT TAKEOVER CONFIRMED … attacker logs in as victim"*). **Action required on deploy: see `MIGRATION.md` §"Post-deploy compromise check".**

---

## 3. SSEM Scorecard (FIASSE v1.0.4)

### Part 1 — Score summary

**Scope:** whole application. **Sampling:** all first-party `.js`/`.ejs` read (≈3.7 k LoC server+client, 1.3 k LoC templates). Not read line-by-line: vendored `flyonui.js`, generated `build.css`, vendored Video.js bundle (integrity-hashed instead). **Limitation:** no live MongoDB/R2/Resend in the sandbox — runtime behaviour against real services is unverified, and scores are held conservatively where that matters.

| | v1 | v2 |
|---|---|---|
| **Overall** | **3.78 Poor** — *account takeover, no tests, no audit trail* | **7.57 Adequate** — *controls verified by tests; gaps are operational (MFA, shared limits, live-DB tests)* |
| Maintainability | 4.00 Poor | 7.38 Adequate |
| Trustworthiness | 3.00 Poor | 7.50 Adequate |
| Reliability | 4.33 Poor | 7.83 Adequate |

**Arithmetic (v1):** Maint = (6 + 5 + 2 + 3)/4 = **4.00** · Trust = (4 + 2 + 3)/3 = **3.00** · Reliab = (4 + 5 + 4)/3 = **4.33** · Overall = (4.00 + 3.00 + 4.33)/3 = **3.78**
**Arithmetic (v2):** Maint = (7.5 + 7.5 + 7 + 7.5)/4 = **7.375** · Trust = (8 + 7 + 7.5)/3 = **7.50** · Reliab = (7.5 + 8 + 8)/3 = **7.83** · Overall = (7.375 + 7.50 + 7.83)/3 = **7.57**

**Maintainability** (weight 25 % each)

| Attribute | v1 | v2 | Evidence |
|---|---|---|---|
| Analyzability | 6 | 7.5 | v1: readable, well-commented, but ~35 copy-pasted `connectDB()` blocks and four near-identical auth middlewares (`utils/jwt.js`). v2: one `requireDatabase` gate, one `resolveIdentity`, central config; auth controller still long. |
| Modifiability | 5 | 7.5 | v1: `app.js` connects and listens at import (*Import-time side effects*), env read at import in `videoDelivery.js`, `nodemailer.js` actually wraps Resend. v2: `createApp()` factory, `config/`, injectable mail transport/R2 client; controllers still call Mongoose directly (no service layer). |
| Testability | 2 | 7 | v1: no tests, app not importable. v2: 75 tests incl. real-app HTTP tests; **not** run against a live Mongo (fake models), so capped at 7. |
| Observability | 3 | 7.5 | v1: `console.*`, `morgan("dev")` (logs reset tokens), no request id (*Unstructured audit trail*). v2: JSON logs, redaction, request ids, audit events, Web-Vitals RUM; no metrics/tracing backend. |

**Trustworthiness** (33.3 % each)

| Attribute | v1 | v2 | Evidence |
|---|---|---|---|
| Confidentiality | 4 | 8 | v1: no CSP/headers; templates downloadable at `/views/*.ejs`; reset token stored plaintext in DB and logged; `password` hash loaded into every user query. Good: AES key `select:false` + `no-store`. v2: CSP, `password select:false`, hashed tokens, URL redaction, views moved out of web root. |
| Accountability | 2 | 7 | v1: none. v2: audit events with actor/target/outcome/request-id for auth + all admin mutations; goes to stdout only (no tamper-evident store). |
| Authenticity | 3 | 7.5 | v1: **reset flow never verified the token**, `Math.random()` OTPs, no algorithm pinning (*Token verification under-specified*), no rate limit. v2: single-use hashed CSPRNG tokens, pinned HS256, lockout, rate limits, session revoke on reset; no MFA, bcrypt not Argon2id. |

**Reliability** (33.3 % each)

| Attribute | v1 | v2 | Evidence |
|---|---|---|---|
| Availability | 4 | 7.5 | v1: no rate limits, unbounded multipart fields, 2 MB JSON on every route, unauthenticated `/smtp-test` holding sockets 2×8 s, `nodemon` as prod `start`. Good: R2 retry/timeouts, `maxTimeMS`. v2: limits, graceful shutdown, caches; limiter is per-process. |
| Integrity | 5 | 8 | Both: authorization derived server-side from DB (Derived Integrity honoured). v1 gaps: enrolment counter drift (`$inc` unconditional → negative values), unvalidated `videoId`, client MIME trusted, 6-digit `userId` birthday collisions. v2: fixed + tests. |
| Resilience | 4 | 8 | v1: auth **fails open** on DB error; unhandled rejection in `courseManagePOST` crashes Node ≥15; fallback handler interpolated `err.message` into HTML. v2: fail-closed 503 mapping, central error handler, last-resort process handlers. |

**Top 3 strengths (v2):** (1) `middleware/csrf.js` + `rateLimit.js` + `security.js` give consistent cross-cutting controls; (2) `utils/tokenService.js` single-use hashed tokens; (3) `tests/security.test.js` encodes each fixed vulnerability as a regression test.
**Top 3 improvements:** (1) shared-store rate limiting / edge rules + MFA for admins; (2) integration tests against real MongoDB + R2 in CI; (3) move audit events to an append-only sink and add alerting.

### Part 2 — Detailed findings

Findings use the playbook template. *Status:* **Fixed** (change + test), **Mitigated**, **Open** (documented residual).

#### OHS-2026-001 · CRITICAL · Password-reset token never verified → unauthenticated account takeover — **Fixed**
- **Where:** v1 `src/controllers/auth.controllers.js` `resetPasswordPOST` (only `Otp.findOne({otpUser})` existence was checked; `req.params.otp` was never compared).
- **CWE-640 / CWE-287 · ASVS 6.4.1 · OWASP A07 · Tag:** *Token verification under-specified*, Authenticity.
- **Evidence (confirmed):** `tests/poc/baseline-reset-takeover.js ../baseline` → victim admin, attacker knows only e-mail → HTTP 200 → password replaced → login succeeds. **Confidence: HIGH.**
- **Impact:** full takeover of any verified account incl. admins (grant paid content, block users, add courses).
- **Fix:** random 256-bit token, SHA-256 hash stored, atomic find-and-delete (single use), TTL, constant-time-safe lookup, token in path only, `no-store` + `no-referrer`, sessions revoked on reset, owner notified. **Tests:** `security.test.js` "password reset requires the emailed token", "valid token works exactly once…", "tokens are stored hashed and expire".

#### OHS-2026-002 · HIGH · Unauthenticated `/smtp-test` — **Fixed (removed)**
- Opened SMTP connections with the app's mail credentials on every anonymous request (≈16 s of sockets), returned config/connectivity details. CWE-306/CWE-200/CWE-400 · ASVS 13.4.2. The app already sends via Resend, so route and `nodemailer` dependency were deleted. **Test:** "templates are not downloadable and the SMTP diagnostic endpoint is gone".

#### OHS-2026-003 · HIGH · Vulnerable dependencies — **Fixed**
- 17 advisories (5 crit/7 high/5 mod, detail in §7): `proxy-addr` (IP spoofing class; the app trusts `req.ip` for blocking), `body-parser`/`qs` (request-parsing), `mongoose`, `morgan`, `nodemailer`, plus deprecated `multer@1.x` (deprecated upstream "impacted by a number of vulnerabilities" — confirmed via registry), `bcrypt→tar` (install-time), dev tools. CWE-1395 · ASVS 15.2.1. **Now:** Express 4.22.3, Mongoose 7.8.14, Multer 2.5.0, bcrypt 6, Morgan/Nodemailer removed → **0 in production tree**. Remaining: `nodemon→minimatch` (dev only). Dependabot + CI `npm audit` added.

#### OHS-2026-004 · HIGH · No anti-automation (login, signup, reset mail) — **Fixed**
- CWE-307/CWE-770 · ASVS 6.3.1, 2.4.1 · API4. Login brute force + bcrypt CPU DoS, reset-mail bombing (paid Resend quota), signup floods. **Now:** per-IP limiters, per-target-email cap (3/h), per-account lockout (5 failures → 15 min), generic failure message. **Tests:** `ratelimit.test.js`, lockout test. *Residual:* in-memory per process (§Open).

#### OHS-2026-005 · HIGH · Unpinned, un-integrity-checked third-party script on the video page — **Fixed**
- `watch.ejs` loaded `cdn.jsdelivr.net/npm/@videojs/html/cdn/…` (floating "latest", no SRI) on the page that receives the AES key; plus an unused Font Awesome *kit* script (zero icon usages) and jQuery 3.6.4 (add-course and watch pages). CWE-829 · ASVS 3.6.1, 15.2.4. **Also discovered:** the `cdn/` directory exists only in `10.0.0-beta.x`; every stable release (10.1 → 10.7) dropped it, so the v1 URL likely no longer resolves to the player. **Now:** `@videojs/cdn@10.7.0` pinned exactly, ES-module closure vendored (175 files/1 MB) with a SHA-256 manifest verified by a test; FA kit, jQuery and Google Fonts removed; CSP `script-src 'self'`.

#### OHS-2026-006 · MEDIUM · Auth middleware fails open — **Fixed**
- CWE-636 · ASVS 16.5.3. DB error → request continued as authenticated (revoked/blocked sessions live during blips). **Now:** 503 / anonymous, never elevated. **Test:** "auth fails CLOSED when the session store is down".

#### OHS-2026-007 · MEDIUM · Missing browser security headers — **Fixed**
- CWE-693 · ASVS 3.4.1/3.4.3/3.4.4/3.4.5/3.4.6/3.4.8. **Now:** CSP (`script-src 'self'`, `script-src-attr 'none'`, `frame-ancestors 'none'`, `object-src/base-uri 'none'`, `form-action 'self'`), HSTS (prod), nosniff, Referrer-Policy, COOP, CORP, Permissions-Policy; `X-Powered-By` removed. CSP violations are reported to `/csp-report`. `CSP_REPORT_ONLY=true` supports staged rollout. *Residual:* `style-src 'unsafe-inline'` is required by the player/FlyonUI (the Video.js CSP guide says so).

#### OHS-2026-008 · MEDIUM · CSRF relied on SameSite=Lax alone; state change via GET `/logout` — **Fixed**
- CWE-352 · ASVS 3.5.1, 3.5.3, 3.3.2. **Now:** Fetch-Metadata/Origin validation + HMAC double-submit token (`__Host-` cookie in prod) on every unsafe request; all 18 POST forms carry the token (template test asserts this); logout is POST-only.

#### OHS-2026-009 · MEDIUM · JS-context injection in admin template — **Fixed**
- `courseManage.ejs:112` — `onsubmit="return confirm('…<%= video.title %>…')"`. HTML-escaping does not protect a JS string inside an attribute (the browser decodes `&#39;` first). The title can originate from an encoder `manifest.title` a contractor supplies → stored XSS in the admin session. CWE-79 · ASVS 1.2.3. **Now:** `data-confirm` read via `dataset`; all inline handlers/scripts/styles removed (**test** forbids reintroducing them).

#### OHS-2026-010 · MEDIUM · Insecure/leaky token & ID design — **Fixed**
- `Math.random()` for OTP/`userId` (CWE-338, ASVS 11.5.1); bcrypt hash used as the emailed token and stored plaintext; e-mail + token in URL and in `morgan("dev")` logs (CWE-532/598, ASVS 14.2.1, 16.2.5); 6-digit random `userId` collides at ~1 k users (birthday bound) causing signup failures. **Now:** CSPRNG, hashed tokens, token-only URLs, route-template logging, `userId` retry-on-collision.

#### OHS-2026-011 · MEDIUM · Reset/verify do not end existing sessions — **Fixed** (ASVS 7.4.3, CWE-613). Reset now revokes all sessions and e-mails the owner (ASVS 6.3.7).

#### OHS-2026-012 · MEDIUM · Source templates publicly downloadable — **Fixed**
- `express.static(src/public)` also exposed `src/public/views/*.ejs`. CWE-540 · ASVS 13.4.7. Views moved to `src/views`; static root has `dotfiles:'ignore', index:false`. **Test:** `/views/login.ejs`, `/.env`, `/src/app.js` → 404.

#### OHS-2026-013 · MEDIUM · Unhandled async errors can crash the process — **Fixed**
- `courseManagePOST` validation-failure path did `await Course.findById(req.params.courseId)` outside try/catch; Express 4 does not catch it → `unhandledRejection` → Node ≥15 exits (an invalid ObjectId + bad body suffices; admin-only, but CSRF-triggerable before OHS-008). CWE-755 · ASVS 16.5.4. **Now:** every handler wrapped; central error handler; process-level handlers.

#### OHS-2026-014 · LOW · Account enumeration (signup text, unverified-before-password, timing) — **Fixed** (ASVS 6.3.8, CWE-204). Identical responses; one bcrypt operation on every login path; signup hashes before lookup. **Test:** "account enumeration…".

#### OHS-2026-015 · LOW · Upload handling — **Fixed**
- Client MIME trusted, no pixel/field limits, EXIF kept, originals served at ≤5 MB, files written before validation, deleted courses leaked files. CWE-434 · ASVS 5.2.2, 5.2.6, 14.2.8. **Now:** decode with `sharp`, pixel cap 24 MP, EXIF stripped, WebP 1280/480 variants, multer limits, write-after-validate, cleanup on delete. **Tests:** `upload.test.js` (7).

#### OHS-2026-016 · LOW · Referer reflected into error-page link — **Fixed** (CWE-601). Only same-site relative paths allowed (`safeBack`).

#### OHS-2026-017 · LOW · Admin logic/data integrity — **Fixed**: `students` counter drifted (unconditional `$inc`, could go negative), session-revoke URL ignored `:userId`, add-enrolment didn't check the course exists, `lang`/`price`/array bounds unvalidated. **Tests:** counter test, revocation-scope test.

#### OHS-2026-018 · LOW · Operational/config hygiene — **Fixed**: `npm start` ran `nodemon`; `.gitignore` mis-anchored (uploads committed) and ignored `scripts/`; no `.env.example`; no startup validation (weak `PRIVATE_KEY` accepted); R2 CORS allowed `GET/HEAD` + `*` headers (now `PUT` + `content-type`, rejects `*`/non-https); `r2-diagnose.js` printed 8 chars of the R2 secret.

#### OHS-2026-019 · INFO · Open items (not fixed — need your decision) — see §10.

### Part 3 — Appendix A: Evaluation checklist (50 items)

*The skill fixes the shape (5 per attribute) but ships no item wording; items below were derived from the FIASSE `S3.2.x` attribute definitions.* `[x]` pass · `[ ]` fail. Format: v1 / v2.

**Analyzability** — [ ]/[x] handlers short & single-purpose · [ ]/[x] no copy-pasted security logic (35× `connectDB`, 4× auth MW) · [ ]/[x] names reflect behaviour (`nodemailer.js`→Resend) · [ ]/[x] config centralized & documented · [x]/[x] security decisions commented with rationale → **1/5 → 5/5**
**Modifiability** — [ ]/[x] no import-time side effects · [ ]/[ ] data access behind a service/repository layer *(controllers call Mongoose directly)* · [ ]/[x] cross-cutting concerns in middleware · [ ]/[x] single place to change security policy · [ ]/[x] dependencies current + automated updates → **0/5 → 4/5**
**Testability** — [ ]/[x] automated tests run in CI · [ ]/[x] app constructible without side effects · [ ]/[x] security controls have regression tests · [ ]/[x] external services stubbable · [ ]/[ ] tests exercise real MongoDB/R2 → **0/5 → 4/5**
**Observability** — [ ]/[x] structured, levelled logs · [ ]/[x] correlation ids · [ ]/[x] failure paths logged · [x]/[x] health endpoint reflects dependency state · [ ]/[ ] metrics/tracing/alerting wired → **1/5 → 4/5**
**Confidentiality** — [ ]/[x] secrets from env, validated at boot · [ ]/[x] no credentials in URLs/logs · [ ]/[x] sensitive fields excluded by default (`password select:false`) · [ ]/[x] headers/CSP + no source disclosure · [x]/[x] content keys only to authorized owner, `no-store` → **1/5 → 5/5**
**Accountability** — [ ]/[x] security events audit-logged · [ ]/[x] actor/action/target/outcome/request-id · [ ]/[x] privileged admin actions attributable · [ ]/[ ] tamper-evident, retained audit store · [ ]/[x] logs never contain secrets → **0/5 → 4/5**
**Authenticity** — [ ]/[x] recovery tokens random, hashed, single-use, expiring **and verified** · [ ]/[x] JWT algorithm pinned, secret strength enforced · [ ]/[x] brute-force controls · [ ]/[x] sessions revoked on credential change · [ ]/[ ] MFA / phishing-resistant option → **0/5 → 4/5**
**Availability** — [ ]/[x] request/field/pixel limits · [ ]/[x] rate limiting · [x]/[x] timeouts on external calls · [ ]/[ ] limits shared across instances · [ ]/[x] unauthenticated endpoints can't consume costly resources → **1/5 → 4/5**
**Integrity** — [x]/[x] authorization derived server-side from DB · [ ]/[x] boundary validation (ids, UUIDs, qualities, bounds) · [ ]/[x] operator-injection guarded / strict queries · [ ]/[x] uploads verified by content · [ ]/[x] derived counters consistent → **1/5 → 5/5**
**Resilience** — [ ]/[x] fails closed on dependency errors · [ ]/[x] central error handling, async errors can't crash · [ ]/[x] errors don't leak internals · [x]/[x] graceful degradation (stale playlist, 503 + Retry-After) · [x]/[x] retry/backoff on transient failure → **2/5 → 5/5**

- Maintainability: **2/20 (10 %) → 17/20 (85 %)** · Trustworthiness: **1/15 (7 %) → 13/15 (87 %)** · Reliability: **4/15 (27 %) → 14/15 (93 %)**
- **Overall: 7/50 (14 %) → 44/50 (88 %)**

---

## 4. Code-review notes (positive controls retained from v1)
bcrypt cost 12; AES-128 HLS with per-video key behind ownership check (`no-store`); `keyHex select:false`; EJS output encoding (`<%-` only for includes); server-side session store with device binding and single-session policy; presigned PUT URLs for upload (video bytes never transit the app); R2 retry/timeout/stale-playlist logic; admin rights re-read from DB per request (ASVS 8.3.2).

## 5. OWASP Top 10 (2021) matrix

| Cat. | v1 | v2 |
|---|---|---|
| A01 Broken access control | Admin session revoke ignored URL user; CSRF on admin actions; open reset | Scoped revocation; CSRF; authz tests; non-admin bounce tested |
| A02 Cryptographic failures | `Math.random` tokens; plaintext reset token at rest; weak-secret accepted | CSPRNG; SHA-256 token hashes; 32-char key enforced; HSTS |
| A03 Injection | JS-context XSS (OHS-009); operator injection not guarded | Removed; `$`-key rejection; `strictQuery` |
| A04 Insecure design | No rate limit/lockout; GET logout; fail-open | Limits, lockout, POST logout, fail-closed |
| A05 Misconfiguration | No headers, `/smtp-test`, source downloadable, nodemon in prod | Headers/CSP, removed, moved, `node` |
| A06 Vulnerable components | 17 advisories | 0 prod |
| A07 Identification & auth | **Takeover (OHS-001)**, enumeration | Fixed |
| A08 Integrity failures | Unpinned CDN script, no SRI | Self-hosted + manifest hash test |
| A09 Logging & monitoring | `console.*`, tokens in logs | Structured + audit + redaction |
| A10 SSRF | Not applicable (no user-supplied URLs fetched) | n/a |

## 6. OWASP API Top 10 (2023) — JSON/media endpoints

| Risk | Finding |
|---|---|
| API1 BOLA | `/stream/:videoId/*` checks course ownership per request (v1 ✓, v2 ✓ + UUID validation + test: non-owner 403) |
| API2 Broken auth | Same fix as OHS-001/004; stream returns 401/503, never redirects |
| API3 Property-level authz | Mass assignment avoided (explicit field copy; qualities whitelisted); `password`/`keyHex` hidden by default |
| API4 Resource consumption | v1: unbounded multipart fields, 2 MB JSON everywhere, 10 000-path upload body → v2: per-route limits (64 kB / 1 MB / 2 kB), rate limits, upload pixel/size caps |
| API5 Function-level authz | Admin API: `isAuthApi`+`checkAdminApi`; tested (403 for non-admin) |
| API6 Sensitive business flows | Signup/reset/verify limited per IP and per target e-mail |
| API7 SSRF | n/a |
| API8 Misconfiguration | Headers, CORS least privilege on R2, generic errors |
| API9 Inventory | Routes enumerated in `src/routes/routes.js`; `/smtp-test` retired |
| API10 Unsafe consumption | R2/Resend calls have timeouts; responses not trusted (mail error handled out of band) |

## 7. SCA (sca-audit) — `npm audit`, 2026-12-02
**v1: 17 advisories — 5 critical, 7 high, 5 moderate** (only scanner reachable in the sandbox; OSV-Scanner/Trivy were not available).

| Severity | Packages (direct ● / transitive ○) | Role |
|---|---|---|
| Critical | `mongoose` ●, `proxy-addr` ○, `concurrently` ●, `shell-quote` ○, `tar` ○ | `mongoose` + `proxy-addr` run in production (`proxy-addr` decides `req.ip`, which the app uses for IP blocking and rate keys); `tar` is install-time (bcrypt build); `concurrently`/`shell-quote` are dev-only |
| High | `bcrypt` ●, `nodemailer` ●, `body-parser` ○, `@mapbox/node-pre-gyp` ○, `brace-expansion` ○, `nanoid` ○, `source-map-js` ○ | `body-parser` and `nodemailer` (via `/smtp-test`) are runtime; `bcrypt`/`node-pre-gyp` install-time; the rest sit under dev/build tooling (PostCSS, nodemon) |
| Moderate | `morgan` ●, `qs` ○, `nodemon` ●, `minimatch` ○, `ip-address` ○ | `morgan` and `qs` runtime; others dev |

Not verified: whether each individual advisory's vulnerable code path is *exercised* by this app (e.g. the `mongoose` advisory) — all runtime-role packages were upgraded rather than triaged away. Also deprecated though not flagged by `npm audit`: `multer@1.x` (registry notice: *"impacted by a number of vulnerabilities, which have been patched in 2.x"*) → upgraded to 2.5.0.

**v2: 0 in the production tree; 2 moderate, dev-only** (`nodemon → minimatch`; `npm audit` proposes only a *downgrade* of nodemon, so it is left and noted). `npm run audit:deps` (prod, `--audit-level=high`) is a CI gate; Dependabot is configured. Recommend adding OSV-Scanner in CI.

## 8. Secrets scan
`detect-secrets` v1: **0 findings**; manual patterns (AWS/GitHub/Slack/Stripe/Resend/Mongo URIs/private keys): none; no `.env` shipped. v2: 20 hits, all triaged false positives in test fixtures/hint text, recorded in `.secrets.baseline`. **Preventive-control gaps fixed:** `.gitignore` anchoring (`public/uploads/*` didn't match `src/public/uploads`; `scripts/` was ignored), `.env.example`, gitleaks job in CI. *Not verifiable here:* git history (no `.git` in the archive) — run `gitleaks detect` on the real repo.

## 9. IaC / infrastructure review (R2 + env)
CORS script restricted to `PUT` + `content-type` and exact https origins; playback never uses R2 CORS (proxied by `/stream`). Recommend (cannot verify from code): R2 API token scoped to one bucket, Object Read & Write only; bucket public access **off**; rotate token if `r2-diagnose.js` output was ever pasted into tickets (it previously printed 8 chars of the secret).

## 10. Open items / residual risk (decision needed)

| ID | Item | Why open |
|---|---|---|
| R-1 | **No MFA**, bcrypt not Argon2id, no breached-password (HIBP) check (ASVS 6.2.12 L2) | Product decisions / new external call |
| R-2 | **Auth cookie name `toJtkn` lacks `__Host-`/`__Secure-` prefix** (ASVS 3.3.1) | Renaming signs every user out; do at a planned release |
| R-3 | Rate limits & session cache are per-process | Needs Redis/edge rules if you scale >1 instance |
| R-4 | `style-src 'unsafe-inline'` | Required by Video.js/FlyonUI; tighten after browser testing with `CSP_REPORT_ONLY` |
| R-5 | Flaticon icon CSS from `cdn-uicons.flaticon.com` (no SRI possible) | License forbids redistribution/modification; self-host only after confirming terms |
| R-6 | Orphaned encrypted video objects remain in R2 after video/course delete | Deleting is irreversible; prune out of band |
| R-7 | Audit events go to stdout | Ship to an append-only log service and alert on `auth.account_locked`, `csrf.rejected`, `ratelimit.exceeded` |
| R-8 | 7-day JWT, no rotation | Mitigated by server-side session validation; consider shorter + refresh |
| R-9 | Tests use fake Mongoose models | Add a CI job with `mongo:7` service container and an R2 mock (MinIO) |

## 11. Limitations
Not run against live MongoDB, R2, Resend or in a real browser (no browser/Lighthouse in the sandbox): CSP, service worker, player and accordion behaviour in browsers are **unverified by execution** — use `CSP_REPORT_ONLY=true` for the first deploy and follow the smoke-test checklist in `MIGRATION.md`.
