# Releasing

## Settings

Saved in Cloudflare: Workers & Pages → `ohs-academy` → Settings → Variables and Secrets, each as type **Secret**. Never in this public
repository. The first eleven are the same as in the Express app on Render: copy them **exactly**, also when one looks odd.

| Name | What it is |
|---|---|
| `PRIVATE_KEY` | Signs sign-ins, push messages, two-step secrets and backups. A different value signs everybody out and stops all notifications |
| `MONGO_URI` | The database address |
| `BASE_URL` | `https://ohsacademy.click` (Render has its own `onrender.com` address here; do not copy that one) |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_ENDPOINT` | The storage. `R2_ENDPOINT` may end with the bucket's name; keep it so |
| `RESEND_API_KEY`, `MAIL_FROM` | E-mail |
| `SUPER_ADMIN_EMAILS` | Super admins, comma separated |

A changed setting reaches the running app for certain with the next release (`npx wrangler deploy`). Cloudflare also suggests copying
the settings into `wrangler.jsonc`: never do that, the file is public. `keep_vars` makes releases leave them alone.

Not needed any more: `SESSION_SECRET`, `CLEANUP_UNVERIFIED`, `TRUST_PROXY`, `PORT`, `NODE_ENV`.

`TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET` (Cloudflare → Turnstile) keep programs from signing up. Without both the check is off.
Resend sends all e-mail. `GMAIL_USER` and `GMAIL_APP_PASSWORD` (a Google account with two-step sign-in, then "App passwords") are the second way:
a link that was turned away is made again and sent through that account, and while a domain such as gmail.com refuses ours the account goes
first; Resend is tried again every six hours. Messages to many never use it.
`RESEND_WEBHOOK_SECRET` (Resend → Webhooks → `<BASE_URL>/webhooks/resend`, all `email.` events except opened and clicked, then "Signing secret")
tells the app within seconds that a message was turned away. Without it the app asks after half a minute, which needs a `RESEND_API_KEY` with full
access: a key that may only send cannot ask, and then every message stays "on the way".
`MAIL_BULK_FROM` is the sender of messages to many. An address on its own subdomain, verified in Resend, keeps their reputation apart
from the mail with links. Without it `MAIL_FROM` is used.

**The storage must let our site read** (once): Cloudflare → R2 → the video bucket → Settings → CORS policy, next to the rule for `PUT`:
`{ "AllowedOrigins": ["https://ohsacademy.click"], "AllowedMethods": ["GET"], "MaxAgeSeconds": 86400 }`. Without it lectures still play, but
through the app, and every six seconds of video count as a request. Dashboard → Connection check shows whether it works.

Optional: `VIDEO_DIRECT=off`, `VIDEO_MARK=off`, `VIDEO_PER_HOUR` (40), `VIDEO_PER_DAY` (150), `TELEGRAM_URL`, `SUPPORT_NOTIFY_EMAIL`, `R2_DOCUMENTS_BUCKET`, `R2_PUBLIC_BASE_URL`, `VAPID_*`, `BACKUPS_ENABLED=false`, `LOG_LEVEL`,
`SW_PUSH_ONLY=1` (switches the offline page and preloading off in every browser; notifications go on),
`PAGES_IN=worker` (paid plan with many visitors), `CORE_NAME` (see "Pages are slow" in `runbooks.md`).

## A normal release

Cloudflare builds it from GitHub. Set up once: Workers & Pages → `ohs-academy` → Settings → Build → connect this repository.

| Field | Value |
|---|---|
| Root directory | `web` |
| Build command | `npm run build:worker` |
| Deploy command | `npx wrangler deploy` |
| Build variable `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` | the output of `openssl rand -base64 32`, always the same one. Otherwise forms that are open during a release fail once |

Release only what is green under "New app" in GitHub Actions. A release takes effect at once and does not interrupt a lecture. Afterwards look at
`/healthz`, sign in, and play a lecture for a minute.

**Going back one release:** Workers & Pages → `ohs-academy` → Deployments → the earlier one → Rollback. Seconds, no data is touched.

On Node or Render instead: `npm ci --prefix web && npm run build --prefix web`, start with `npm start --prefix web`, health check `/healthz`.

## The domain

Since 23 December 2026, 21:29 UTC, `ohsacademy.click` and `www` are Custom Domains of the Worker `ohs-academy`. The name servers are Cloudflare's
(before: `aster.dns-parking.com` and `helios.dns-parking.com` at Hostinger, where the name is registered). The e-mail records are "DNS only".

Set for the domain, and to be left so:
- E-mail address obfuscation, server-side excludes and automatic HTTPS rewrites **off**: they change our pages.
- Web Analytics **off**. Cloudflare switches it on by itself for a new domain and puts its script into every page.
- Security level **essentially off**: many students share one address of their phone company and would be asked to prove themselves. The app has its own limits.
- Always use HTTPS on, TLS 1.2 or newer.

**Going back to Render:** in Render resume the service `ohs-academy` and wait until its `/healthz` answers. Then remove the two Custom Domains and add `@` and `www`
as CNAME to `ohs-academy.onrender.com`, DNS only. Minutes. Progress and payments made in between stay in the database. The Express app does not know the second step
for admins, "What's new", the privacy text and the "I have paid" requests; it ignores them. It also sends all e-mail by Resend and has no check against programs.

Go back when one of these lasts longer than 10 minutes: more than 2% of requests fail; signing in fails; lectures do not start; the first page takes longer than 5 seconds.

**After two quiet weeks:** switch the `workers.dev` address off, delete the Render service, remove `src/` in a change of its own.
