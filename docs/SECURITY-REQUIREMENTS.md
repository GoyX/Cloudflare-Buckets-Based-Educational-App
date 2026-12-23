# Security requirements (derived) — v3

Skill: prd-securability-enhancement. No PRD existed, so requirements were derived from the shipped features (ASVS 5.0 L2; every ID verified in the pack). ✅ = enforced and covered by a test; ⚠ = open.

| Feature | Requirement (ASVS) | Where | Test |
|---|---|---|---|
| Sign-up | policy: ≥8/≤128, not common, not name/e-mail, taken as typed (6.2.1, 6.2.4, 6.2.8) | `validator.js`, `passwordPolicy.js` | security: signup policy ✅ |
| Verify e-mail | random, expiring, single-use token (6.4.1) | `issueToken`, `Otp` TTL 10 min | security: verification ✅ |
| Login | brute-force controls (6.3.1); uniform failure + timing (6.3.8) | author's limiter + dummy bcrypt | security: login ×3 ✅ |
| Reset password | token verified, single use, hashed at rest, sessions ended, owner notified (6.4.1, 7.4.3, 6.3.7) | `auth.controllers.js` | security: reset ✅; exploit script vs old code |
| Forgot password | same answer for known/unknown, incl. throttled (6.3.8) | `forgotPasswordPOST` | security: forgot ✅ |
| Change password | current password required; policy; other sessions ended; notice (6.2.x, 7.4.3, 6.3.7) | `changePasswordPOST` | features ✅ |
| Sessions | server-side validation, fail closed (7.4.1, 16.5.3); HS256 pinned (9.1.2) | `jwt.js` | security: fail-closed ✅ |
| Auth cookie prefix | `__Host-`/`__Secure-` (3.3.1) | — | ⚠ R-3 |
| MFA | (6.3.x/6.5.x) | — | ⚠ R-1 |
| All POST | CSRF token + Fetch-Metadata (3.5.1); state change not via GET (3.5.3) | `csrf.js` | security: CSRF, logout, template lint ✅ |
| Pages | CSP, HSTS, nosniff, frame-ancestors, referrer (3.4.x); no third-party script (3.6.1) | `security.js`, vendor script | security: headers; unit: vendor manifests ✅ |
| Video | owner-only playlists/segments/key; ids validated (8.2.x) | `stream.controllers.js` | security: stream ✅ |
| Admin | authz per request (8.3.2); audited (16.3.x); CSRF | `jwt.js`, `logger.audit` | security/features: admin ✅ |
| Super admin | named only in server config; checked per request; password again before removing access or data; history cannot be deleted | `roles.js`, `confirmPassword.js`, `adminAction.js` | roles, accounts, settings, history tests ✅ |
| Support center | typed/limited input; escaped output; admin-only; rate limited (1.2.x, 2.4.1) | author's controller | features: support ×4 ✅ |
| App status | admin-only, allow-listed level, escaped | `appStatus.js` | features ✅ |
| Uploads | content verified, bounded, metadata stripped (5.2.2, 5.2.6, 14.2.8) | `storageEngine.js` | upload ×7 ✅ |
| Logging | structured, encoded, no secrets, tokens never in logs (16.2.5, 16.4.1, 14.2.1) | `logger.js`, `requestContext.js`, `serverLog.js` | unit, features ✅ |
| Errors | generic, last-resort handler (16.5.1, 16.5.4) | `errorHandlers.js` | security ✅ |
| Dependencies | no known high/critical (15.1.1, 15.2.1) | CI `audit:deps`, Dependabot | CI |
| Web root | only intended files (13.4.7); no version header (13.4.6) | `app.js` | security ✅ |
