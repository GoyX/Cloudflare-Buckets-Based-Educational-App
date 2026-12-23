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
`GMAIL_USER` and `GMAIL_APP_PASSWORD` (a Google account with two-step sign-in, then "App passwords") send all e-mail through that account;
if it fails or its limit of about 500 a day is reached, Resend sends instead.

Optional: `TELEGRAM_URL`, `SUPPORT_NOTIFY_EMAIL`, `R2_DOCUMENTS_BUCKET`, `R2_PUBLIC_BASE_URL`, `VAPID_*`, `BACKUPS_ENABLED=false`, `LOG_LEVEL`,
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

## The move from Render, once

Nothing about the videos and files changes. Both apps use the same database, so students keep their account, sign-in, courses and progress.

**Days before; students notice nothing**
1. The Worker `ohs-academy` is released and has the settings above. Within a minute it makes the first backup; its log says `backup.done`.
2. Check the backup: `npm run restore --prefix web -- latest` says `checked, nothing written`.
3. Try everything on the `workers.dev` address with an **admin** account. A student account would be signed out of the real app by the one-device rule.
   Uploading files works only after the switch, because the storage accepts uploads only from the real address.
4. The log line `db.connected` shows `nearestMs` below 10. Otherwise set `CORE_NAME`.
5. Add the domain to Cloudflare (free plan) and copy every DNS record from Hostinger, all as "DNS only". `@` and `www` still point to
   Render. Compare each record, above all the e-mail ones: `resend._domainkey`, `send` (TXT and MX), `mail`, `_dmarc`.
6. At Hostinger replace the name servers with the two from Cloudflare. Both sides answer the same, so nothing changes for visitors. Wait until
   Cloudflare shows the domain as **Active**, and one more day for old answers to run out.

**The switch, about 5 to 10 minutes**
1. Delete the DNS records `@` and `www`, and add both as Custom Domains of the Worker (Settings → Domains & Routes). Cloudflare makes the certificates.
2. Check: `/healthz`, an existing sign-in still works, a lecture plays, a file downloads, a new sign-in, an e-mail arrives, a test notification arrives, an
   admin uploads a small file.
3. Leave Render running. Nobody reaches it, and it is the way back.

**Going back to Render:** remove the two Custom Domains and add `@` and `www` again as CNAME to `ohs-academy.onrender.com`, DNS only. Minutes. Progress and payments
made in between stay in the database. The Express app does not know the second step for admins and the "I have paid" requests; it ignores them.

Go back when one of these lasts longer than 10 minutes: more than 2% of requests fail; signing in fails; lectures do not start; the first page takes longer than 5 seconds.

**After two quiet weeks:** switch the `workers.dev` address off, stop Render, remove `src/` in a change of its own.
