# Migration guide v1 → v2

## 0. Read first: post-deploy compromise check
v1 allowed **unauthenticated takeover of any verified account** (see `ASSESSMENT-REPORT.md` OHS-2026-001). You cannot know from code whether it was used. After deploying v2:

1. **Force every user to sign in again** (kills any session an attacker created). Either rotate `PRIVATE_KEY` (invalidates all JWTs) or, in `mongosh`: `db.sessiongroups.updateMany({}, { $set: { sessions: [] } })`.
2. **Review admins:** `db.users.find({ admin: true }, { email: 1, userName: 1, userId: 1 })` — any you don't recognise? Any admin whose password you didn't set?
3. **Review enrolments and blocks:** unexpected values in `users.courses` (free paid content), unexpected documents in `blocks`.
4. **Search old logs** (the v1 `morgan` access log recorded the path): `POST /reset-password/<email>/<anything>` that returned `200` and was soon followed by a successful `POST /login` from a different IP is the attack signature; also bursts of `POST /forgot-password`.
5. Optional hygiene: rotate the R2 token and Resend key if `r2-diagnose.js` output (it printed 8 characters of the R2 secret) or `/smtp-test` output was ever shared.

## 1. Required environment changes
| Variable | Change |
|---|---|
| `PRIVATE_KEY` | **Must be ≥ 32 random chars in production or the server refuses to start.** If yours is shorter, generating a new one signs everyone out (acceptable after step 0). |
| `BASE_URL` | **Must be `https://…` in production** (used in e-mail links and Origin checks). |
| `TRUST_PROXY` | New. Hops in front of the app (default `1`). Wrong value ⇒ every request appears to come from the proxy ⇒ per-IP rate limits and IP blocks are wrong. Behind Cloudflare *and* a PaaS router use `2`. |
| `NODE_ENV=production` | Must be set. |
| `MAIL_USER`, `MAIL_PASS`, any SMTP vars | **Remove** (SMTP path deleted; mail is Resend only). |
| `RESEND_API_KEY`, `MAIL_FROM`, `R2_*`, `MONGO_URI` | Unchanged names; all validated at boot. |
| `UPLOAD_DIR` | New, optional: point at a persistent volume — PaaS disks are usually ephemeral and v1 stored thumbnails on local disk. |
| `SUPPORT_TELEGRAM_URL` | New, optional (the payment page previously linked to bare `https://t.me/`). |

See `.env.example` for every option.

## 2. Database
- **No destructive migration.** New collection `tokens` (+ indexes) is created automatically on first start (Mongoose `autoIndex`).
- Old collection `otps` is no longer used: `db.otps.drop()` once you've confirmed v2 works.
- `users` gain optional fields `failedLoginCount`, `lockUntil`, `passwordChangedAt` — existing documents need no update.
- **Outstanding verification / reset e-mails stop working** (new token format and URLs); affected users use "resend verification" (`/verify`) or "forgot password".
- Existing sessions and the `toJtkn` / `deviceId` cookies keep working (names unchanged).
- Existing courses: `videoId` is now validated as a UUID and `qualities[].label` as `[A-Za-z0-9_-]{1,32}`. Both match what the encoder produces; a course saved with other values would fail validation on its *next* edit. Check: `db.courses.find({"chapters.videos.videoId": {$not: /^[0-9a-f]{8}-/}})`.

## 3. Behaviour/route changes users may notice
| v1 | v2 |
|---|---|
| `GET /logout` | `POST /logout` (button on profile). `GET /logout` just redirects. |
| `GET /verify/:id/:otp` verified immediately | `GET /verify/:token` shows a confirm button; `POST` verifies |
| `POST /verify/:id` (resend) | `POST /verify/resend` with e-mail; page at `/verify` |
| `/reset-password/:email/:otp` | `/reset-password/:token` |
| `/smtp-test` | removed |
| Error pages returned HTTP 200 | proper 4xx/5xx |
| Signup says "e-mail already registered" | same neutral message for both cases (anti-enumeration) |
| Login says "verify your e-mail" before checking the password | only after a correct password |
| 5 wrong passwords | 15-minute lock (`LOGIN_MAX_FAILURES`, `LOGIN_LOCK_MINUTES`) |
| Passwords | common passwords (top-10k list ≥ 8 chars) and passwords containing your name/e-mail are rejected |
| Templates | moved to `src/views` (nothing served from there) |
| Thumbnails | newly uploaded images are converted to WebP (two sizes); old JPG/PNG files keep working unchanged |

## 4. Deploy steps
```bash
node -v                      # >= 20.19
npm ci                       # runs postinstall: vendors the pinned Video.js player (src/public/js/vendor/videojs)
npm run build:css            # only if you changed templates/classes; build.css is committed
npm test                     # 76 tests, ~12 s, no external services needed
npm run audit:deps
NODE_ENV=production npm start   # (never `nodemon` in production)
```
Re-apply least-privilege R2 CORS once: `npm run r2:cors -- https://your-domain.example`.

## 5. Staged rollout & smoke test (browser behaviour could not be tested in the build sandbox)
1. First deploy with `CSP_REPORT_ONLY=true`. Watch logs for `csp.violation`; fix or allow-list, then remove the variable to enforce.
2. Click through: sign up → e-mail → verify → login → home → course → payment page → **play a video (seek, change quality, fullscreen)** → profile → logout.
3. Admin: add course with thumbnail + one encoded video (verifies presigned upload + CORS), add chapter/video on an existing course, delete video (confirm dialog), grant/remove a course, block/unblock.
4. DevTools → Application: `/sw.js` registered; go offline → navigate → `/offline` page.
5. Confirm `/healthz` is 200 and that a request shows `X-Request-Id` and a JSON access-log line.

## 6. Rollback
Code is stateless; redeploy v1 and its env. Data created by v2 is compatible (extra user fields are ignored). v1 is **vulnerable (OHS-2026-001)** — roll back only briefly.
