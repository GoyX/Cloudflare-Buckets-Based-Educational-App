# When something is broken

First look: `https://ohsacademy.click/healthz`, then the log in Cloudflare (Workers & Pages → `ohs-academy` → Observability). Every line is one event with a
name, such as `db.connected`. It never holds names, e-mails or passwords.
If it began right after a release, go back first and search afterwards: `deploy.md`, "Going back one release".

## Nobody can sign in
1. `/healthz` fails as well: see "The database is gone".
2. Only signing in fails: look for `http.crashed`. Was `PRIVATE_KEY` changed? Put the old value back; everybody is signed in again.
3. One student only: Admin → the student's page shows whether the account is deactivated and which devices are signed in; Admin → Security lists blocks.
   After too many wrong passwords the account unlocks by itself.
4. An admin lost the phone with the codes: the ten one-time codes work. None left: a super admin removes them
   as admin and adds them again, which switches the second step off. For the last super admin: delete the field `mfa` of their user in Atlas.

## Lectures do not play
1. Admin → Diagnostics (super admins) checks the storage and names what fails.
2. All lectures: the R2 access key expired or was deleted. Make a new one in Cloudflare → R2 → API tokens, and save `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`.
   Do not change `R2_ENDPOINT`.
3. They play, but the number of requests a day is high again: Dashboard → Connection check → "Video straight from storage". If it says that the storage
   does not allow our site, the bucket's CORS rule for `GET` is missing (`docs/deploy.md`). To send all video through the app: `VIDEO_DIRECT=off`.
4. One student, "could not play" after opening very many lectures: the limit against copying programs (`video.too_many` in the logs). It ends by itself
   within the hour; `VIDEO_PER_HOUR` and `VIDEO_PER_DAY` change it.
5. One lecture: its stored files are missing or were never finished. Upload it again as a new lecture.
6. "A browser extension is recording the player": the student turns the extension off. If students without one see it, switch "Keep out extensions"
   off under Dashboard → App settings → Video protection; it counts from the next lecture that is opened.
7. One student: the support message contains the player's diary.

## A new lecture does not finish
The line under its progress bar says why. What was uploaded is kept, so "Try again" or "Continue" is always safe.
1. "On the processor" although the computer has a graphics card: open `chrome://gpu` and look for "Video Encode: Hardware accelerated". Update the driver,
   and switch on "Use graphics acceleration" in the browser's settings.
2. "The storage refuses the upload": the CORS rule for `PUT` of the video bucket must allow our site (`node scripts/set-r2-cors.js`). If only R2 is
   blocked, pieces go through the app by themselves.
3. The browser cannot read the file: save it as MP4 (H.264, AAC), or use Chrome or Edge on Windows or a Mac.
4. "Adding lectures and files is turned off": Dashboard → App settings → Adding content.
5. As a way out: `node scripts/encode-video.js lecture.mp4`, then "Add from an encoded folder" on the course's page.

## The database is gone
1. MongoDB Atlas → cluster `ohs`. A free cluster pauses after long disuse and has limits for connections and size.
2. Network access must allow `0.0.0.0/0`: Workers have no fixed address.
3. Until it is back the app lets nobody in, on purpose. Cached files and the offline page still work.

## Data was lost or damaged
Every night a copy goes to the private bucket under `backups/`, and is kept for 14 days. It can only be read with `PRIVATE_KEY`: **keep that value in a
password manager as well**; without it the copies are useless.
1. Make a new, empty database: another name at the end of the address is enough.
2. With `PRIVATE_KEY` and the `R2_*` settings in the environment, on any computer with Node:
   ```
   cd web && npm ci
   npm run restore                                # lists the copies
   npm run restore -- 2026-12-24                  # checks one, writes nothing
   RESTORE_TO='mongodb://…/restored' npm run restore -- 2026-12-24 --write
   ```
   It refuses a database that already holds data.
3. Look at it, then point `MONGO_URI` to it. Whatever happened after the copy is not in it: up to a day.

## A bad release
Go back (above). If browsers keep showing something old: set `SW_PUSH_ONLY=1`. Every browser then replaces the service worker at its next visit, and notifications go on.

## Pages are slow
- `db.connected` with `nearestMs` above 10: Cloudflare placed the object far from the database. Set `CORE_NAME` to another word, such as `core2`, and compare. Nothing is lost.
- Error 1027, or everything fails until 3 in the morning (Iraq time): the free plan's daily amount is used up. Workers Paid (5 dollars a month) ends it at once.

## A secret became public
| Secret | What to do | What students notice |
|---|---|---|
| Database password | New password for the database user in Atlas, save `MONGO_URI`, delete the old user | nothing |
| R2 keys | New key, save both values, delete the old key | nothing |
| Resend key | New key, save it, delete the old one | nothing |
| `PRIVATE_KEY` | Save a new value of 64 random characters. Keep the old one safe for 14 days, for the old backups | everybody signs in again and allows notifications again; admins set up the second step again |
| An admin's password | Admin → Admins: remove; they are signed out at once | nothing |

Then look through the admin history for things nobody remembers doing.

## Every three months
Restore the latest copy into an empty database and look at it. A copy that was never restored is a hope, not a backup.

## E-mails do not arrive
0. Dashboard → Mail (super admins) shows who is still without their message and why. Confirm an address by hand or send again right there.
   Everything "on the way" for hours: the app may not ask Resend, see `RESEND_WEBHOOK_SECRET` in `deploy.md`.
1. Resend → Emails: "bounced" with `550-5.7.1 ... very low reputation of the sending domain` means Gmail refuses the domain. It recovers only slowly, and
   only while no program signs up with strangers' addresses: check that `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET` are set.
2. To reach Gmail at once: set `GMAIL_USER` and `GMAIL_APP_PASSWORD` (see `deploy.md`). The log says `mail.gmail_failed` when Google refuses that sign-in.
   Send no message to many meanwhile: every one that is turned away delays the recovery.
3. For one student: dashboard → the student → confirm the address by hand, or (super admin) make a link for a new password. Pass it on only to that student.
