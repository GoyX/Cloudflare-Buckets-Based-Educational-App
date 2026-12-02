# Security Requirements (derived) — OHS Academy

Skill: **prd-securability-enhancement**. There was no PRD, so the feature list below was reverse-engineered from the shipped routes and views; each feature gets security requirements (ASVS 5.0, target **Level 2**; every ID verified in `data/asvs`) with the mechanism, the test that proves it, and status. Requirements the product owner must still decide are marked **DECISION**.

| Feat. | Feature | Requirement | ASVS | Mechanism (file) | Test | Status |
|---|---|---|---|---|---|---|
| F1 | Sign-up | Passwords ≥ 8, ≤ 128, not in common list, not derived from name/e-mail, taken exactly as typed | 6.2.4, 6.2.8 | `utils/passwordPolicy.js`, `validator.js` | `unit` password policy; `security` legacy-trim | ✅ |
| F1 | | Response and timing must not reveal whether an e-mail exists | 6.3.8 | hash-before-lookup, generic note | `security` enumeration | ✅ |
| F1 | | Anti-automation on registration | 2.4.1 | `rateLimit.js` signup 5/h/IP | `ratelimit` | ✅ |
| F2 | E-mail verification | Activation token CSPRNG, expiring, single-use; GET must not change state | 6.4.1 | `tokenService.js`, `verifyGET/POST` | `security` verification | ✅ |
| F3 | Login | Brute-force/credential-stuffing controls | 6.3.1 | IP limiter + per-account lockout (5/15 min) | `security` lockout; `ratelimit` | ✅ |
| F3 | | Failure messages identical for unknown user / wrong password / locked | 6.3.8 | `loginPOST` | `security` enumeration | ✅ |
| F3 | | MFA for administrators | 6.3.x / 6.5.x | — | — | **DECISION** (R-1) |
| F4 | Forgot / reset password | Reset token random, short-lived, single-use, verified server-side | 6.4.1 | `tokenService.consume` | `security` reset (3 tests) | ✅ |
| F4 | | Owner notified; other sessions terminated after reset | 6.3.7, 7.4.3 | `resetPasswordPOST` | `security` | ✅ |
| F4 | | Token never in logs / Referer / cache | 14.2.1, 16.2.5, 3.4.5 | route-template logging, `no-store`, `no-referrer` | `security`, `unit` vitals path | ✅ |
| F4 | | Password not checked against breached-password corpus | 6.2.12 | — | — | **DECISION** (external HIBP call) |
| F5 | Sessions | Server-side validation each request; revocation effective; single-session policy; fail closed | 7.4.1, 16.5.3 | `utils/sessionManager.js`, `jwt.js` | `security` fail-closed, revoke | ✅ |
| F5 | | JWT algorithm allow-list; strong key | 9.1.2 | `jwt.verify(..., {algorithms:["HS256"]})`, `config` ≥ 32 chars | `unit` config | ✅ |
| F5 | | Cookie `Secure` + prefix | 3.3.1 | `Secure` in prod; `__Host-csrf` | — | ⚠ auth cookie unprefixed (R-2) |
| F6 | Browse catalog / course page | Output encoding; CSP; no third-party script | 1.2.x, 3.4.3, 3.6.1 | EJS `<%=`, `middleware/security.js`, vendored player | `security` headers + template lint | ✅ |
| F7 | Pay (manual, via support) | No payment data handled in-app | — | support link configurable | — | n/a |
| F8 | Watch video | Only owners can fetch playlists/segments/key; key never cached; ids validated | 8.2.x, 8.3.2 | `utils/ownership.js`, `stream.controllers.js` | `security` stream; `performance` HLS | ✅ |
| F9 | Profile / logout | Logout is non-idempotent → POST + CSRF | 3.5.3 | `logoutPOST` | `security` logout | ✅ |
| F10 | Admin: courses/users/security | Authorization re-checked per request; privileged actions audited; CSRF | 8.3.2, 16.3.x, 3.5.1 | `checkAdmin*`, `logger.audit`, `csrf.js` | `security` admin (3) | ✅ |
| F10 | | Thumbnail upload: content-verified, bounded, metadata stripped | 5.2.2, 5.2.6, 14.2.8 | `utils/storageEngine.js` | `upload` (7) | ✅ |
| F10 | | Direct-to-R2 upload via presigned PUT, short TTL, least-privilege CORS | 13.x | `videoDelivery.getUploadUrl`, `set-r2-cors.js` | — (needs live R2) | ✅ / unverified live |
| F11 | Platform | Dependencies free of known high/critical issues; remediation window documented | 15.1.1, 15.2.1 | `npm run audit:deps`, Dependabot | CI | ✅ (**DECISION**: set SLA, e.g. critical 7 d / high 30 d) |
| F11 | | Last-resort error handler; generic errors | 16.5.1, 16.5.4 | `middleware/errorHandlers.js` | `security` 500 test | ✅ |
| F11 | | Logs: structured, encoded, no secrets | 16.2.5, 16.4.1 | `utils/logger.js` | `unit` logger | ✅ |
| F11 | | HSTS, nosniff, frame-ancestors, COOP, Referrer-Policy | 3.4.1/4/5/6/8 | `helmet` + custom | `security` headers | ✅ |
| F11 | | Do not expose version info | 13.4.6 | `x-powered-by` off | `security` | ✅ |
| F11 | | Web tier serves only intended files | 13.4.7 | views moved; `dotfiles:'ignore'` | `security` | ✅ |

**Abuse cases covered by tests:** reset with forged token · reset-mail flood · login brute force · enumeration · CSRF (token, cross-site, forged origin) · GET-logout · operator/prototype injection · Referer reflection · fake-image upload · decompression bomb · non-owner stream access · fail-open on DB outage.
