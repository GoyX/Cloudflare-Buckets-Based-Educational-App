# Redesign + course page fix

## Bug fix: "تعذّر تحميل الكورس" on every course page
`Course.findById(id).select("-chapters")` combined with `keyHex: { select: false }` in the schema made Mongoose send
`-chapters` **and** `-chapters.videos.keyHex`; MongoDB rejects that with `Path collision at chapters.videos.keyHex`.
`courseGET` now uses an inclusion projection (same style as the watch page) and also loads chapter/lesson titles and
durations for the new course outline. Stream keys are never selected.

## Also fixed
- Payment page showed the student's **e-mail** as "معرّفك", but admins look students up by the 6-digit `userId`.
  It now shows the same ID as the profile page, with a copy button.
- `manifest.json` used `shortname` (invalid); it is `short_name` now, with `lang`/`dir`.
- Delete confirmations used inline `confirm('...<%= title %>...')` which breaks on titles containing an apostrophe;
  they now use `data-confirm`.
- Missing thumbnails (404 after a redeploy, because `/uploads` is on the server disk) now show a placeholder instead
  of a broken image. The real fix is to store thumbnails in R2 like the videos.

## UI / UX redesign (all pages)
- One hand-written stylesheet: `src/public/css/ohs.css` (tokens, components, pages). `build.css`, Tailwind and FlyonUI are
  no longer linked by any page (files left in place so `npm run build:css` still works; they can be removed).
- Light "ward" theme by default, dark by system preference, and the watch page is always dark ("lights down").
- Brand blue kept from the logo. The dashed "stitch" line (echoing the logo ring) is used for dividers, lesson progress
  and the continue-watching ring.
- Fonts: IBM Plex Sans Arabic (UI) + Readex Pro (headings). Icons: one inline SVG sprite (no icon-font CDN requests).
- Navigation: bottom tab bar on phones, top bar on desktop, skip link, active state by `aria-current`.
- Full-screen blur loader replaced by a thin loading line at the top of the page.
- Course page: sticky buy panel, outline of chapters/lessons (lock icon until purchased, links once owned).
- Visible labels on every field, 44px touch targets, `prefers-reduced-motion`, hover only on hover-capable pointers.
- Removed: `flyonui.js`, `home.css`, `navbar.css` (unused now).

# Update notes — performance, security, UX

All changes are backwards compatible: no schema changes, no data migration, same env vars, same routes.
Run `npm install` (adds `compression`) and deploy. `build.css` is already rebuilt.

## Security (please deploy this part first)
- **Password-reset account takeover fixed.** `POST /reset-password/:email/:otp` never checked the token in the link, so anyone who knew an email could request a reset and set a new password. The token is now verified (constant-time), is single-use, and a reset signs the account out everywhere.
- `/smtp-test` was public (made the server open outbound SMTP connections on demand). Now admin-only.
- Login: 10 wrong passwords per account+IP → 15 min pause (keyed by account+IP so students sharing a carrier IP are not affected). Verification/reset e-mails limited to 3 per 10 min per target; sign-ups 60/hour/IP.
- Security headers (nosniff, frame, referrer, HSTS on HTTPS). Error fallback page now escapes output.

## Performance
- Session check cached 15 s (was 2 DB queries on every request and every video segment). Logout, admin revoke, new login, reset and blocks evict the cache immediately. `SESSION_CACHE_TTL_MS=0` disables it.
- View counter batched (one DB write per 10 s instead of one per page view); flushed on shutdown.
- Home page loaded the whole catalogue to show one course and fetched an unused counter; course/watch pages load only needed fields, use `.lean()` and parallel queries.
- gzip compression for HTML/CSS/JS (not video), versioned immutable caching for CSS/JS, long caching for thumbnails/icons.
- Removed: 1.7 MB `favicon.svg` fetched by every page, unused Font Awesome kit, unused Montserrat, jQuery (watch page), duplicate manifest/icon tags. Thumbnails now lazy-load.
- Production logging no longer prints every static file/video segment. Thread pool 4→16 so login bursts can't stall static/video. Keep-alive tuned for proxies. Graceful SIGTERM.
- `npm start` now runs `node` (nodemon moved to `npm run start:dev`).
- Index added on `Otp.otpUser`.

## Features / UX
- Watch page: lesson sidebar, previous/next, auto-play next (with cancel), resume from last position, per-lesson progress + course completion (stored in the browser only).
- "Continue watching" card on home; course search on shop page (5+ courses); active nav item; Cairo font actually applied; show/hide password; double-submit protection on auth forms; offline banner; fixed loader overlay sticking on Ctrl/middle-click; `/offline` page fixed.

## Not changed (recommendations)
- Thumbnails are served at upload size; resize on upload (e.g. `sharp`) for further savings.
- No Content-Security-Policy yet (inline scripts + CDNs need a dedicated pass).
- Uploads are stored on local disk; move to R2 if the host filesystem is ephemeral.
- Service worker was never registered, so it was removed rather than enabled.
