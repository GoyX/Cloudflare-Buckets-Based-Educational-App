# Everything at once: live updates, a tidier dashboard, several announcements

- **Live.** Chat messages, who is online, typing, all badges and announcements arrive the moment they happen, over one open connection. Nothing is asked for
  every few seconds any more. An open page changes in place when what it shows has changed.
- **No page is loaded again** after an action. The one exception is the button shown when a browser extension has blocked the video.
- **Dashboard:** what waits for an answer is on top, the rest in four groups. **App settings:** sections that open, in four groups, each with its own save.
- **Account:** a small arrow opens Dashboard and Private chat, for admins, on phones too.
- **Under the video:** "finished", previous and next, and three dots for the rest.
- **A course one has:** progress and "Continue" come first, then the lectures; what the course is about is folded away.
- **The bars** at the top and bottom have a layer of their own, and nothing in a page can come out over them.
- **What's new:** up to six at once, each for students, admins or both, listed with stop and delete. The one that is on now is taken over.
- **Greetings** (super admins, Dashboard → Greetings): own words for each part of the day in both languages. The ready-made phrases are gone; one plain
  greeting remains for each part where nothing is written.
- **App settings → Features:** files have a switch of their own. It starts as the switch for uploads stood.
- **Private chat:** a super admin can clear all messages of a chat, for both sides.

No new environment setting and no migration. Going back to the version before: announcements made since then are not shown there.

---

# Splash screen

- When the app is opened, its icon stands in the middle for a moment and then fades into the page, with or without a connection. Not again while
  someone moves around, and never for more than a few seconds however slow the network is.
- **App settings → Splash screen** (super admins): on or off, the screens it plays on (the home page at first), how long it stays, and what stands at the
  bottom: up to four lines, each in its own size, or a picture; its position and distance from the bottom; and whether that is also shown at the end of
  chosen pages or of all pages. With a preview.

# Private chat, slides, own icon, feature switches, and "finished" by hand

- **Greeting.** The home page greets by the hour of the reader's own clock, with many phrases in both languages.
- **Finished.** Students mark a lecture as finished beside the video, or choose several on the course's page, and can take it back. The statistics for
  admins still count only what was really watched.
- **Private chat** (Dashboard → Private chat): between a super admin and one admin at a time. Sending, sent, read and failed; online, last seen, typing;
  delete for both; the super admin can lock a chat so that the admin only reads. Nobody else can read it, not even another super admin.
- **Slides** (Dashboard → Home page slides, super admins): up to 10 pictures or GIFs at the top of the home page, each with an optional title, text,
  link and button, and how the row behaves. Without a slide, nothing is shown.
- **App settings → Features** (super admins): switches for new courses, new uploads, messages to many, support messages, activation requests, marking as
  finished, device notifications and private chat. All start on. The server refuses what is off.
- **App settings → Site icon** (super admins): one picture becomes the icon in tabs, at the top of the pages, in notifications and on the installed app.
- **App notice:** a box decides whether it also goes out as a notification. The same text is sent once.
- **Search:** the sheet can be pulled down to close, turns round in the middle of its movement, and typing is never held back by the results. The
  line in the search button stands between the word and the key in Arabic too.

No new environment setting and no migration.

---

# "What's new" for students, for admins, or both

- **Dashboard → What's new** (super admins): for students and for admins separately, whether they see the window, and whether it also comes as a
  notification and as an e-mail. News published before shows to everyone, as it did, without either.
- The notification follows each person's own choice about announcements and quiet hours; opening it shows the window again. The e-mail leaves as a
  "message to many": in small groups, within the daily limit, never to those who unsubscribed.
- Saving a change sends only what has not been sent. Switching something off, or stopping the news, takes notifications back and keeps e-mails that have not left.
- Messages to many can be limited to students or to admins too.

No new environment setting and no migration.

---

# New lectures are encoded by the browser

- **Choose the videos, and that is all.** On a course's page, or while making a course: one or more files, a title for each. The admin's computer
  encodes, encrypts and uploads at the same time, with the graphics card where there is one, and each lecture appears by itself when all of it has arrived.
- Every lecture has a progress bar on all pages of the admin area: reading, encoding, uploading, checking, published, and the time left.
- A closed tab, a lost network, a crash or a faulty driver costs at most the pieces that were being made. See the table in `docs/architecture.md`.
- **Dashboard → App settings → New videos** (super admins): largest file, largest picture up to 4K, whether larger ones are made smaller or refused, whether the
  original quality is stored, and 480p, 720p and 1080p with their quality. As delivered, new lectures get the same versions as before.
- **Dashboard → App settings → Adding content** (super admins): switches for new courses and for new uploads (lectures and files). What has begun is finished.
- Uploads wait instead of stopping when the session ends, try again by themselves when the server or the storage refuses, and a course cannot be
  deleted while lectures for it are on their way.
- Locking or hiding a course file right after renaming it counts now; before, the file could stay open with a message that it had changed.
- Published lectures cannot be written over any more. The same encoded folder can still be used in two courses.
- The encoding scripts stay as a way out, repaired: every file they make now plays on phones, turned videos stay upright, two files with one name no longer
  mix, and the key's file is readable by its owner only.

No new environment setting and no migration. New: `mediabunny` and `@mediabunny/aac-encoder` (MPL-2.0), used by the build only.

---

# The number stays on the picture in full screen; scrollbars in the app's colours

- iPhones opened full screen in Apple's own player, where the student's number cannot be shown. Now it is always our player: where a browser does not
  let a page fill the screen, the player fills the window. A gesture that opens the system's player leads back to ours.
- On a phone held upright the number could stand on the black area above or below the picture. It is always on the picture now, also after turning.
- No picture-in-picture while the number is switched on: that small window shows the video without it.
- Slim scrollbars in the design's colours on computers. Phones draw their own; Android takes the colour where it can, iPhones do not allow it.

---

# Video straight from storage: far fewer requests, fewer interruptions, harder to copy

**Before the release:** add the CORS rule for `GET` to the video bucket (`docs/deploy.md`). Without it lectures play as before, without the saving.

**Why 20,000 requests a day:** every six seconds of video were one request to the app, and every half minute of watching another. Together 82%.

- The player reads the encrypted pieces from R2 itself. If that fails, the same piece comes through the app without the student noticing.
- What was watched is told every two minutes instead of every thirty seconds; the place is kept on the device every ten seconds, and a report that did
  not arrive is told again. The number of unread messages is asked every five minutes (push messages still change it at once). Scrolling over a list
  of lectures no longer fetches them.
- Storage: a slow answer is overtaken by a second request after 1.5 seconds; failures are repeated with growing pauses. While the database does not
  answer, whoever is watching goes on. During a release, questions and pages are asked again instead of showing an error.
- The video key and the lists of pieces arrive locked for the page that asks: an extension that looks for videos in the traffic finds none. Extensions
  that record inside the page are put out, and Chrome refuses to copy the picture. What cannot be put out stops the video with an explanation. Very many different lectures in a short time are refused. The student's number moves over
  the picture. Dashboard → App settings → Video protection: its text, colour, strength, size, angle, copies, place, animation and times, with a preview.

New settings, all optional: `VIDEO_DIRECT`, `VIDEO_MARK`, `VIDEO_PER_HOUR`, `VIDEO_PER_DAY`. No migration, no new dependency.

---

# Mail that arrives, messages to many, light and dark

**Why mail did not arrive:** programs signed up with strangers' addresses, which ruined the domain's reputation; Gmail turns its mail away.
Resend accepted every message, so the app believed all was well. See "E-mails do not arrive" in `docs/runbooks.md`.

- Resend is the main way. What is turned away goes again, with a new link, through a Gmail account if one is set.
- **Mail** (`/admin/mail`, super admins only): what did not arrive and why, confirm by hand, send again, bring in earlier messages.
- **Messages to many** (`/admin/mail/write`, super admins only): headings, text, pictures and GIFs, buttons, lists, own colours; to everyone, chosen
  people, or by course, language, joining date, activity or waiting payment. It sends in small groups, at most 60 a day unless changed,
  pauses by itself when more than one in five is turned away, and every message has a link to unsubscribe.
- **Appearance** in the settings: as the device, light or dark, on this device. The colours are the same as before.
- Sign-up notices common slips such as `gamil.com`.

New settings, all optional: `RESEND_WEBHOOK_SECRET`, `MAIL_BULK_FROM`. New collections `mails` and `mailcampaigns`, one new field on users; no
migration, no new dependency.

---

# Super admins and settings

**Set `SUPER_ADMIN_EMAILS` on the server** (the e-mail of your verified account; comma separated for more than one),
or nobody can do the super admin things below. That person signs in again afterwards.

| Super admins only | All admins |
|---|---|
| Add and remove admins | Add and edit courses and files |
| Deactivate and erase students | Give or remove a student's course |
| Application settings | Answer support messages |
| Delete courses | View analytics |
| Block devices and IP addresses | Manage a student's devices and sessions |
| Download a student's full data | Post the home page announcement |
| R2 diagnostics | |

- Admins can look at super admin and other admin accounts but not change them. A block never locks out a super admin.
- Super admins are named only on the server: nothing in the app can create or remove one.
  Taking an e-mail off the list leaves that person an ordinary admin, whom another super admin can remove.
- Removing an admin signs them out at once; their account stays as a student account.
- **Deactivate** stops sign-in and keeps everything. **Erase** (only after deactivating) removes the account, progress,
  downloads, sign-ins, devices, notifications and support messages, and blanks the name in the admin history. It cannot
  be undone. Both, and removing an admin, ask for your password again.
- Super admin actions are written in the admin history, which the app cannot delete from.
- **Settings** (`/admin/settings`): open or close sign-ups, the one-device limit, the support Telegram link, upload size
  and file types, and the login lockout. Until saved, the server's environment values apply. No secrets there.

New collection `settings`, one new field each on users and admin actions; no migration, no new dependency.

---

# Analytics

Admin only, under Dashboard → التحليلات (`/admin/analytics`).

- **Overview:** active students, watch time, lecture and course-page views, downloads and signups over 7, 30 or 90
  days, compared with the period before, with a chart for each, and the standing of every course.
- **Course:** how many enrolled students started, reached half way and finished; each lecture's viewers and average
  share watched; each file's downloads and who uploaded it.
- **Lecture:** how much of the audience watched each part, where most leave, and which part is replayed most.
- **Students:** a searchable list and, for each, everything held about them (account, progress per lecture,
  downloads, devices, sign-ins, support messages, notifications), with a JSON export.
- **Admin history:** who created, uploaded, changed, locked, deleted or enrolled what. Starts on the day this is
  deployed.

**What is recorded:** sums per student, day and course; one progress record per student and lecture (the stretches
actually played, so skipped parts do not count); downloads; sign-ins with IP and device; admin changes. No clicks,
keystrokes or screen recording. Admins' own browsing is not recorded. Watch progress comes from the student's player,
so a determined student could inflate their own figures.

**Kept:** daily sums 13 months, sign-ins 6 months, the rest until the course is deleted. New collections
`activitydays`, `lectureprogresses`, `filedownloads`, `signins`, `adminactions`; no migration, no new settings, no
new dependency. The privacy notice for students is not part of this change.

---

# Notification center and push; course cover uploads off

- **Center** (`/notifications`, bell in the top bar with an unread count): new and replaced files, new lectures, the
  admins' platform notice, and support tickets being resolved or reopened. Opening one marks it read; "mark all as
  read" clears the rest. Unread items about the same thing are grouped. Kept 90 days.
- **Who is told:** students enrolled in the course (files, lectures), everyone verified (platform notice), the sender
  (their ticket). Never the person who did it. Hidden or locked files are announced when they become downloadable.
- **Push** to Android, desktop browsers and iPhone/iPad. On iOS 16.4+ the site must first be added to the Home Screen.
  Permission is asked only when the user taps. Turning it on or off for a device is under Profile → Settings. A device receives only while its sign-in is current: signing out, or
  signing in elsewhere (one session per student), stops it until they sign in on it again.
- `/sw.js` is a real service worker again, for push only: it intercepts no requests and caches nothing.
- New collections `notifications` and `pushsubscriptions` (indexes created automatically); new dependency `web-push`.
  No data migration and no new required settings.
- **Course covers:** no uploading or changing. A course without a usable cover shows a built-in one, including those
  whose old images were lost from the server's disk. Covers already in R2 still load.

---

# Course documents (files on courses, chapters and lectures)

- **Admins** attach files on the manage page and while creating a course, chapter or lecture: drag and drop, progress,
  cancel/retry, rename, describe, reorder, replace, hide, delete. At most 10 per lecture (held by a unique index).
- **Students** (enrolled only) see them on the course and watch pages, with a download panel: progress, cancel, retry,
  resume, and cancellation on sign-out.
- **Locks** on a single file, a lecture, a chapter or a course; a parent lock cannot be undone from below.
  They apply to **files only, not video playback**.
- **ZIP files** are unpacked in the admin's browser (no server cost) and each file inside is uploaded and checked on
  its own; the server never accepts an archive. Limits: 100 files, 500 MB unpacked, password-protected ones refused.
- **Content checks** refuse macros (including old `.doc/.xls/.ppt`), PowerPoint "run program" actions,
  PDF scripts, launch actions, forms that script, and CSV cells a spreadsheet would execute. A refused
  PDF can usually be re-saved with "Print to PDF". Files are inspected one at a time to spare a small server.
  These are structural checks, not antivirus.
  Files carried inside a PDF or Office document (attachments, "package" objects) are judged by name: programs,
  scripts, web pages, archives and old or macro-enabled Office files are refused and named in the message; other
  attachments (print settings, data, pictures) are allowed and are not themselves inspected.
  Because some of these rules also catch harmless files, the admin can publish a flagged PDF (script, attachment,
  password, unreadable structure) or CSV (formula) with "upload anyway"; this is written to the audit log.
- **Fix:** with the bucket name on the end of `R2_ENDPOINT`, document uploads failed after reaching 100% (`NoSuchKey`),
  as did the cleanup job. Both now work with the setting unchanged. Do not "correct" it: stored videos depend on it.
- **Storage** is private. Browsers upload with a short-lived signed URL; the server inspects a copy before publishing it.
  Downloads are streamed through the app (no download URLs), so sign-out and locks take effect during a download.
- **Deploy:** read the "Course documents" block in `.env.example`, then run `npm run r2:cors https://your-domain` again.
  New collection `coursedocuments` (indexes are created automatically); `documentsLocked` flags on courses, chapters
  and lectures default to off, so no data migration.
- **Also removed again:** `src/public/views` (downloadable template copies that a merge had brought back) and
  `src/routes/smtp-test.route.js`.

---

# v3.1: merge fixes on top of the latest snapshot

- **Regression fixed:** `src/public/views` (29 stale template copies) was back inside the static web root, so
  `/views/login.ejs` etc. returned **200** again. Removed; a test now guards it. Also removed the dead
  `src/routes/smtp-test.route.js` (unmounted, and it `require`d the no-longer-installed `nodemailer`).
- **R2 self-healing re-applied** to the current `videoDelivery.js` (it was missing from the latest snapshot): after
  `R2_HEAL_AFTER_FAILURES` (default 5) *connection* failures within 30 s the client and connection pool are rebuilt;
  HTTP answers from R2 never trigger it. `/healthz` now includes `r2: { resets, recentFailures, ... }` (informational).
- **Connect timeout:** default is 8000 ms again (the snapshot had 3000 ms, which is what your support ticket shows
  failing). Set `R2_CONNECT_TIMEOUT_MS=3000` to restore the old value. Failed attempts now log how long they took.
- `/sw.js` serves a self-removing service worker (cleans up leftovers from earlier test builds).
- Tests: 75 (added resilience + regression tests).

---

# v3: security & performance hardening (on top of the support-center update)

Everything below is additive to the previous update: routes, features, the in-memory rate limiter,
`serverLog`, app status, support center and change-password all behave as before unless noted.
Full detail: `docs/ASSESSMENT-REPORT-v3.md`, `docs/MIGRATION-v3.md`.

- **Dependencies**: 17 advisories (5 critical) -> 0 in the production tree (Express 4.22, Mongoose 7.8.14,
  Multer 2, bcrypt 6; `morgan` and `nodemailer` removed).
- **Browser security**: CSP (`script-src 'self'`, no inline scripts), HSTS, nosniff, frame-ancestors, COOP/CORP,
  Permissions-Policy; CSRF token + Fetch-Metadata on every POST (21 forms); logout is POST-only.
- **No third-party origins**: video player (`@videojs/cdn@10.7.0`, pinned), jQuery (admin add-course only) and
  both font families (SIL OFL) are self-hosted by `scripts/copy-vendor-assets.js` with SHA-256 manifests.
  The old `cdn.jsdelivr.net/npm/@videojs/html/cdn/...` URL does not exist in any stable release.
- **Auth**: fails closed when the session store is down (it used to log "failing open"); reset/verify links carry a
  256-bit random token and only its SHA-256 is stored (no schema change); uniform login timing; forgot-password
  throttle no longer reveals which e-mails exist; password policy (common-password list, no name/e-mail) on signup,
  reset and change-password; passwords are no longer trimmed (old trimmed passwords still log in).
- **Admin integrity**: enrolment counters can't drift or go negative; session revoke is scoped to the user in the
  URL; deleting a course removes its thumbnails; privileged actions write audit events.
- **Uploads**: images are decoded with `sharp` (pixel cap, EXIF stripped) and stored as WebP 1280/480 with `srcset`.
- **Ops**: `/smtp-test` removed; templates moved to `src/views` (they were downloadable at `/views/*.ejs`);
  structured JSON logs + request ids; `serverLog` redacts token paths; validated config (refuses to start in
  production with a weak `PRIVATE_KEY`, non-https `BASE_URL`, ...); `.env.example`, fixed `.gitignore`, CI, Dependabot.
- **Tests**: 52 (`npm test`, ~5 s, no external services).

---

# Update: support center, player fit, profile

- **Support page `/support`** (open to everyone; signed-in students are recognised automatically):
  - "الفيديو لا يعمل؟" troubleshooting guide for problems that are usually on the user's side (internet, VPN/DNS,
    extensions, browser, device time, one-device-per-account).
  - "كيف تشترك في دورة" moved here from the home page (the home page now just links to the support center).
  - Report form: **page** drop-down, then an **issue** drop-down that follows the chosen page (catalogue in
    `utils/supportCatalog.js`, also used to validate on the server), plus the message. Guests give a name and a
    contact instead. Limit: 5 reports per student (or IP) per hour.
- **What the admin receives** (Dashboard -> رسائل الدعم -> `/admin/support`): sender name, account ID (linked to the
  student's admin page), e-mail, page, issue, message, device/connection details, the **browser console log**
  (errors, warnings, failed requests, player errors, pages opened; kept in `sessionStorage`, URL paths only) and the
  **server log** for that student (failed requests and `console.error` raised while serving them, kept in memory by
  `utils/serverLog.js`; e-mails masked, secrets removed). "نسخ التقرير كاملاً" copies everything as text.
  Optional e-mail alert: set `SUPPORT_NOTIFY_EMAIL` (comma separated).
- **Telegram link is now a setting**: set `TELEGRAM_URL` (e.g. `https://t.me/your_username`). It was the bare
  `https://t.me/` placeholder before; it is used on the payment and support pages.
- **Player no longer leaves a black band** under (or beside) videos that are not 16:9: the box now takes the real
  video shape (reserves 16:9 while loading) and never grows taller than the screen.
- **Profile**: the hard-coded blue picture is replaced by a letter avatar (first letter of the name, colour from the ID).
  A `westkern.github.io` link was added to the footer of the profile page only.
- Navbar has a "الدعم" entry; the watch page links to the video troubleshooting + report form.

# Update: status notice, password change, navbar

- **Features list removed** from the home page.
- **App status notice.** Dashboard -> "حالة التطبيق": choose a type (إعلان / تنبيه / صيانة), write the text (max 400
  characters) and publish. It shows at the top of the home page for everyone; "إخفاء الحالة" hides it and keeps the text
  for next time. Stored in one MongoDB document (`models/appStatus.js`, `utils/appStatus.js`), cached for 15 s
  (`APP_STATUS_CACHE_MS` to change), updated instantly when you save. Route: `POST /admin/app-status` (admins only).
- **Password change for signed-in students.** New page `/change-password` asks for the current and the new password.
  Wrong current password is rejected, 10 attempts per account per 15 min, the new password must differ, and all OTHER
  devices are signed out while the current one stays signed in. Signed-in users who open `/forgot-password` are sent
  there; the profile link points to it. Signed-out users keep the e-mail reset flow unchanged.
- **Navbar looked signed-out on some pages.** `/forgot-password`, `/reset-password/...`, `/verify/...` and the 404 page
  never looked the visitor up, so the login buttons appeared. They now run `checkAuth`.
- Requests for missing files (e.g. an old thumbnail) now get a tiny plain 404 instead of a full rendered error page.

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
