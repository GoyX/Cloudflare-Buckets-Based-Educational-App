# OHS Academy — Cloudflare R2 educational platform

Express 4 · MongoDB (Mongoose 7) · Cloudflare R2 (encrypted HLS video) · EJS · Tailwind 4 / FlyonUI · Resend e-mail.

Students buy/enrol in courses (enrolment is granted by an admin after manual payment), then stream AES-128-encrypted HLS from R2 through an authenticated proxy. Admins manage courses, users, sessions and IP/device blocks.

## Quick start
```bash
cp .env.example .env     # fill in values (see comments)
npm ci
npm run dev              # CSS watcher + nodemon (development only)
npm test
```
Production: `NODE_ENV=production npm start`. The server **refuses to start** with a weak `PRIVATE_KEY`, a non-https `BASE_URL` or missing required settings.

## Layout
```
src/
  server.js            process entry: config → DB → listen, graceful shutdown
  app.js               createApp(): pure factory (no side effects) used by server and tests
  config/              validated, frozen configuration
  middleware/          security headers/CSP, CSRF, rate limits, sanitizer, request id + access log, errors
  controllers/ routes/ HTTP layer (all handlers wrapped so async errors reach the error handler)
  utils/               auth (jwt.js), sessions, token service, mailer, R2 delivery, upload pipeline, logger …
  models/              Mongoose schemas
  views/               EJS templates (NOT in the static root)
  public/              static assets only (css build, js, icons, uploads, vendored player)
  sw/sw.js             service worker source (served at /sw.js)
scripts/               video encoder, R2 CORS/diagnostics, vendor copy
tests/                 node:test suites + fakes; tests/poc = proof of the v1 vulnerability
docs/                  assessment, performance, requirements, migration
```

## Security model in one screen
- **AuthN:** bcrypt(12); JWT (HS256 pinned) *plus* server-side session validation on every request, 1 active session per user (admins exempt), device binding, IP/device blocks; per-IP rate limits + per-account lockout; e-mail verification and password reset use 256-bit single-use hashed tokens.
- **AuthZ:** admin flag re-read from DB per request; video access = course ownership checked per playlist/segment/key request.
- **Browser:** CSP `script-src 'self'` (no inline script anywhere), CSRF (Fetch-Metadata + HMAC double-submit), HSTS, nosniff, frame-ancestors none, Referrer/Permissions policies; token pages are `no-store`.
- **Fail closed:** DB outage ⇒ 503/anonymous, never elevated access.
- **Observability:** JSON logs with redaction, request ids, `audit:true` events for security-relevant actions.
- Details and residual risks: `docs/ASSESSMENT-REPORT.md`.

## Operating notes
- Behind a proxy set `TRUST_PROXY` correctly (rate limits and IP blocks depend on it).
- Rate limits/session cache are per process; use a shared store or edge rules before running multiple instances.
- Thumbnails live on disk (`UPLOAD_DIR`) — use a persistent volume.
- Updating the player: bump `@videojs/cdn` (exact version) → `npm ci` → run tests (they verify the vendored manifest).
- Icon font is loaded from Flaticon's CDN (licence prevents vendoring); see `docs/ASSESSMENT-REPORT.md` R-5.
