# Migration: performance-update → v3

No routes were removed except `/smtp-test`. Data stays compatible; **no database migration is required**.

## 1. Environment
| Variable | Change |
|---|---|
| `PRIVATE_KEY` | **≥ 32 random chars or production refuses to start.** Changing it signs everyone out. |
| `BASE_URL` | **must be `https://…` in production** |
| `MONGO_URI`, `RESEND_API_KEY`, `R2_*` | now validated at boot in production (missing ⇒ refuses to start) |
| `TRUST_PROXY` | default `auto` (skips Cloudflare and internal proxies; `1` is wrong on Render and breaks per-IP limits/blocks) |
| `CSP_REPORT_ONLY`, `HSTS_INCLUDE_SUBDOMAINS`, `UPLOAD_DIR`, `LOG_LEVEL`, `MAIL_TIMEOUT_MS` | new, optional (see `.env.example`) |
| `MAIL_USER`/`MAIL_PASS`/SMTP | not used (SMTP route removed) |
| `TELEGRAM_URL`, `SUPPORT_NOTIFY_EMAIL`, `APP_STATUS_CACHE_MS`, `SESSION_CACHE_TTL_MS`, `UV_THREADPOOL_SIZE` | unchanged |

## 2. Data
- `otps` documents now hold the **SHA-256 of a random token** instead of a bcrypt hash. Verification/reset e-mails sent
  *before* the deploy stop working (users request a new one; they expire in 10 minutes anyway).
- `users.password` is now `select: false`. If you have **your own scripts** that read `user.password`, add `.select("+password")`.
- New course saves validate `videoId` as a UUID and quality `label` as `[A-Za-z0-9_-]{1,32}` (matches what the encoder emits).
  Check existing data: `db.courses.find({"chapters.videos.videoId": {$not: /^[0-9a-f]{8}-/}})`.
- Sessions and cookies (`toJtkn`, `deviceId`) are unchanged — nobody is signed out by the deploy.

## 3. Behaviour changes users/admins may notice
- Logout is a button (POST); `GET /logout` just redirects to the profile.
- New passwords: common passwords and passwords containing your name/e-mail are rejected; passwords are no longer trimmed.
- Forgot-password: after 3 requests the page keeps showing the neutral message (nothing is sent) — same for unknown e-mails.
- Rejected image uploads show the error on the form; new thumbnails are WebP (old JPG/PNG keep working).
- Errors return real status codes (404/403/429/503) with the same pages.
- Fonts, player and jQuery come from your own server (each font file is 10–46 KB and only the weights/subsets a page uses are fetched).

## 4. Deploy
```bash
node -v                     # >= 20.19
npm ci                      # postinstall vendors player, jQuery and fonts into src/public (needs no network after install)
npm test                    # 52 tests, ~5 s
npm run audit:deps
NODE_ENV=production npm start   # (`npm run start:dev` is the nodemon variant)
npm run r2:cors -- https://your-domain.example   # re-apply least-privilege CORS (PUT + content-type only)
```
**Rollout:** first deploy with `CSP_REPORT_ONLY=true`, watch logs for `csp.violation`, then remove the variable.

## 5. Smoke test (browser behaviour could not be tested in the build sandbox)
1. Sign up → verify link → login → home → course → **play a video (seek, quality, fullscreen)** → profile → change password → logout.
2. Forgot password → link → new password → old sessions are signed out.
3. `/support` as guest and as member; admin sees the ticket (`/admin/support`); app-status banner set/cleared.
4. Admin: add course with thumbnail + encoded video (**checks presigned upload + CORS + the extracted add-course script + jQuery**), add chapter/video, delete video (confirm dialog), grant/remove a course, block/unblock.
5. Fonts render (Arabic + Latin), no requests to Google/jsDelivr in DevTools → Network.

## 6. If an older release (before the reset fix) was ever deployed
That release allowed unauthenticated takeover of any verified account. Check admins (`db.users.find({admin:true})`), unexpected `users.courses` grants and `blocks`, search old access logs for `POST /reset-password/<email>/<x>` followed by a login from another IP, and sign everybody out once (rotate `PRIVATE_KEY`).

## 7. Rollback
Stateless: redeploy the previous build. Tokens issued by v3 simply stop working there.
