# Architecture

One app, two hosts: **Cloudflare Workers** (production) and **Node** (Render, or a laptop).

```
browser ─► host/worker.ts or host/node.ts ─► server/http/front.ts ─► video, files, covers, beacons
                                                   │
                                                   └─► Next.js pages (app/) ─► server/ask.ts ─► server/core ─► MongoDB, R2, e-mail, push
```

- `server/core` holds all rules: who may do what, and what they get to see. Pages and routes only ask it by name.
- On Node it is called directly. On Workers a request cannot keep a database connection, so **one Durable Object, "Core"**,
  keeps it, runs `server/core`, and draws the pages. Eight small **"Helper"** objects hash passwords and send push messages.
- Videos and files stay in R2. For files the app checks permission and passes the bytes through; it never stores them.
- Videos are encrypted, and the player reads the encrypted pieces **straight from R2**, by addresses signed for six hours. The app gives out
  only the lists and the key (`core/video.ts`). If a network does not let R2 through, or R2 does not answer within five seconds, the same
  piece comes through the app, and after some minutes the direct way is tried again (`web/ui/video-source.ts`).
- New lectures are encoded **by the admin's own browser** (`web/encoder/`, a thread of its own): the graphics card where there is one, the
  processor otherwise. Finished pieces go straight to R2. See "How a new lecture is made".
- `core/housekeeping.ts` runs every hour, and shortly after a file is published. Timer on Node, alarm on Workers.

## Decisions

| Decision | Instead of | Why | How to go back |
|---|---|---|---|
| Workers, Free plan | Render | The owner's wish; tested with 16,000 requests, no failure and no CPU limit reached | `docs/deploy.md`, Going back |
| OpenNext | vinext | Runs the real Next.js build; vinext is still marked beta | `web/open-next.config.ts` and `host/worker.ts` only |
| Pages drawn inside Core | in the Worker | The free plan allows a Worker 10 ms of computing; an object 30 s | `PAGES_IN=worker` |
| Native MongoDB driver | Mongoose | Smaller, runs on Workers, version 7.10 closes two known holes | – |
| A new nonce for each page | hashes, or `'unsafe-inline'` | Keeps scripts strictly limited. Cost: pages are not made in advance, so the page shell and small answers do that job | – |
| Medical words for the search are a list an admin adds on "Search words" (`web/search/medical.ts`) | words built into the search | The titles are English, students also type Arabic. The search itself knows no subject; every group can be changed | Delete the groups on that page |
| Search on the device, helped by meaning | a search server | Works at once and on a bad line; nothing to pay for | Remove the `ai` binding: search by words stays |
| Search is a sheet over the page; `/search` remains as an address | a page of its own | Reached from anywhere without losing one's place | `web/ui/finder.tsx` |
| Windows and lists are the browser's own `<dialog>` and `popover` | a component library | Focus, Escape and layers come for free, nothing to download | `web/ui/dialog.tsx`, `web/ui/menu.tsx` |
| A check that a person signs up (Cloudflare Turnstile, free) | limits by address only | Programs used strangers' addresses; Gmail then refused all our mail | Remove `TURNSTILE_SECRET` |
| What became of each message is kept (`mails`, 180 days), and messages to many (`mailcampaigns`) | Resend's own pages | The app never learned that mail was turned away. Resend's broadcasts would need every student's address copied there | Unset `RESEND_WEBHOOK_SECRET`; leave the pages unused |
| Pieces of video straight from R2 | through the app | One request to the app for every six seconds of video was 70% of all requests (14,400 of 20,500 on 24 December 2026). R2 allows ten million reads a month and does not charge for traffic. The pieces are encrypted, so a signed address alone is worthless | `VIDEO_DIRECT=off` |
| The key travels locked for one player (ECDH P-256, AES-GCM) | plain, for whoever has the cookie | Download programs and browser extensions copy the list and the key; now they get a key they cannot open. Only iPhones before iOS 17.1, which play by themselves, get it plain. The lists travel locked in the same way, under an address and a type that say nothing of video, so an extension that watches the traffic finds none | `videoKey`, `videoList` in `core/video.ts` |
| Functions that an extension replaced are put back from a frame in which no script may run (`ui/shield.ts`); an empty Clear Key makes Chrome refuse to copy the picture | refusing whoever has an extension | Students notice nothing, the extension gets nothing. Only what cannot be removed stops the video | Dashboard → App settings → Video protection |
| The student's number moves over the picture | nothing | No browser can stop a screen recorder; a copy now says whose it is. The super admin decides how it looks and moves (`mark/look.ts`) | Dashboard → App settings → Video protection, or `VIDEO_MARK=off` |
| Full screen is always our player; where a browser offers only its own (iPhones, browsers inside other apps) ours fills the window (`ui/fullscreen.ts`) | the system's player | Nothing of ours can be drawn over the system's player, so the number and our messages were missing. For the same reason there is no picture-in-picture while the number is on. In Safari the address bar can stay visible | `fillWindow`, `keepOurPlayer` in `ui/player.tsx` |
| New lectures are encoded in the browser with WebCodecs and Mediabunny | the script with ffmpeg by hand; ffmpeg.wasm; a paid encoding service | Nothing to install, the graphics card is used, and pieces are sent while others are still made. ffmpeg.wasm cannot use the graphics card and is many times slower. Mediabunny (MPL-2.0, no dependencies, about 450 KB compressed, downloaded only by admins who add a video) reads and writes the files; it is built into one file and never runs on the server | "Add from an encoded folder" on the course's page, with `scripts/encode-video.js` |
| News travels over one open connection | asking every few seconds | Instant, and fewer requests: an open app costs one when it opens. Server-sent events only go one way | `docs/architecture.md`, The open connection |
| Nightly copy to R2 | – | The free database plan keeps no backups | `BACKUPS_ENABLED=false` |
| One switch of the domain | moving page by page | The owner allows 30 minutes; two apps behind one address is the riskier way | `docs/deploy.md`, Going back |

## How a new lecture is made
1. The browser asks the server for a place (`core/admin/videos.ts`, collection `videouploads`). The **server** makes the id and the key, and keeps the
   rules that were set at that moment (Dashboard → App settings → New videos).
2. The file is cut into pieces of about six seconds, at the same moments for all versions. The plan is told once and never changes.
3. H.264 that phones can play is copied for "original". Everything else is decoded once and encoded for each version, straight from the decoder to
   the encoder. Every piece can be made by itself, is encrypted with AES-128 and a starting value of its own, and is sent at once.
4. The server lists the storage, compares every piece with the plan, writes the lists itself, and only then shows the lecture.

| What goes wrong | What happens |
|---|---|
| Tab or browser closed, computer off | The next visit to the admin area shows the lecture as not finished. Chrome and Edge from version 158 on remember the file: one press goes on. Others ask for the same file again, and check that it is the same. Pieces already stored are kept |
| No network, or a slow one | Waits as long as it takes and goes on by itself; fewer pieces at a time after failures, more when it goes well |
| The network does not let R2 through | Pieces up to 32 MB go through the app |
| The graphics card fails, hangs for 30 seconds or draws a wrong picture (the first picture is compared) | The stretch is made again, then on the processor, then the slowest and safest way |
| The encoder's thread dies | A new one goes on; after three times the lecture is stopped and the others continue |
| Signed out | Waits. Signing in again, in any tab, is enough |
| The server or the storage refuses for a while | Tries again by itself after 15 seconds, 30, 60 and so on, up to every quarter of an hour |
| Uploads are switched off, or the limits changed, meanwhile | What has begun is finished by the rules it began with. Every chosen lecture has begun, also one that still waits for its turn |
| Somebody deletes the course | Refused while a lecture for it was worked on within the last hour |
| The same upload in two tabs | Only one of them works on it |
| An answer is lost | Every question may be asked twice; a lecture is never shown twice |
| Given up | Cleared away after 14 days, or two minutes after "Remove" |

## What may be kept, and where

| Answer | Kept by |
|---|---|
| Scripts, styles, fonts, player, encoder (name contains a hash or version) | everyone, one year |
| Course covers | everyone, one year; a new cover gets a new name |
| The site's own icon (`/site-icon/…`), the slides (`/slides/…`) and the splash screen's picture (`/splash/…`), under random names | everyone, one year |
| Pictures and films of "What's new" (`/news/<random name>`) | everyone, one year; the text only for those who are signed in |
| Pictures in messages to many (`/mail/<random name>`) | everyone, one year; other sites may show them, because mail programs do |
| Icons, built-in pictures | everyone, one week |
| Pages and their data | nobody |
| Playlists, video keys, files, search index, answers to actions | nobody (`no-store`) |
| Encrypted pieces of video from R2 | at most the student's own browser, for a while; without the key they are noise |
| Catalogue and settings | the server's memory, for seconds; the same for every visitor |
| Service worker | only offline: one page without personal content, with the splash screen and its two pictures written into it |

## Data the new app adds
Collections `videouploads`, `ratelimits`, `paymentrequests`, `searchmisses`, `searchvectors`; new optional fields on users, lecture progress and
courses; settings `privacy`, `mark`, `video`, `news`, `icon`, `slides` and `splash`, and under `main` `coversOn`, the switches of `core/features.ts`, `creditText`, `creditUrl`. "What's new" keeps in `news.to` who sees the window and
whether it also comes as a notification and an e-mail, and in `news.sent` what has gone out, so nothing goes twice; its e-mails are messages to many. Nothing is renamed or removed, so the Express app runs on the same database.

`housekeeping` deletes: closed support tickets after 180 days, unfinished uploads (of videos after 14 days, with their pieces), unread search phrases after 90 days, copies of
the database after 14 days, files of earlier "What's new" windows after a day.

## Limits worth knowing (Cloudflare Free)
| | Allowed | Our use |
|---|---|---|
| Requests a day | 100,000 | About 48 for a student's tour of the app; a lecture is about 3, and one more for every two minutes watched |
| Reads from R2 a month | 10,000,000 | each 6 seconds of video is one: 420,000 to 800,000 |
| Object time a day | 13,000 GB-s | about 11,060 if someone is there all 24 hours |
| Outside addresses in one call | 50 | push in batches of 40 |
| Search by meaning | 10,000 neurons a day | one short question each; search by words goes on without it |

Measured on 24 December 2026, before video went straight from R2: 20,500 requests by 14:15 UTC, of them 14,400 pieces of video, 2,400 reports of what was
watched, 1,400 pages, 900 times the number of unread messages. 33 students watched 24 hours of video. Without the pieces, and with a report every two
minutes, the same day is about 3,500 to 4,500 requests (an estimate: measure again after the release). If the limit is ever reached, Cloudflare answers with an error until midnight UTC. The paid plan (5 dollars a month) has 10 million requests a month and more object time.

## The open connection
Every open app of a signed-in person keeps one WebSocket to `/live` (`ui/live.ts`). What changes is sent over it at once: the numbers on the badges, a
message, who is there, who is typing, a new announcement, and "this page has changed", after which the page fetches its new content and swaps it in place.
Nothing is asked for at intervals. `core/live.ts` knows who is connected and tells them; `core/lines.ts` answers what they send. A function in `core/`
that changes something others can see calls `changed(...)`.
- Whoever connects is looked up like any other request: the cookie, the session, and our own address as the origin. Everything asked over the connection goes
  through the same `core/` functions, which look the person up again. The connection ends when the session does.
- On Workers the object Core holds the connections and may sleep meanwhile; Cloudflare answers the 30-second sign of life without waking it. On Node it is the
  package `ws` (MIT, no dependencies, used by the Node host only): Node has no WebSocket server of its own.
- A lost connection is made again after a growing, uneven wait, and then the page catches up. After five minutes in the background it is closed. Where a network
  lets no such connection through, a chat asks every 15 seconds, and the badges are right after each page.
- A release ends all connections; they come back by themselves.

## Private chat
`core/chat.ts`; collections `chats` (one for each pair of a super admin and an admin), `chatmessages`, `chatpresence`. Everything
goes over the open connection (below). `rev` counts every change of a chat, so an answer holds only what came after the last one the page has. A message carries a key made by the page:
sent again after a lost answer, it is still there once. A notification says who wrote, never what, and is not sent while the chat is on the other's screen.

## Finished, by hand
`doneAt` with `markedAt` is the student's own mark; `reopenedAt` takes "finished" back until the end is reached again (`isDone` in `core/activity.ts`).
`completedAt` and the watched pieces stay what the player reported, and only they count in the statistics.
