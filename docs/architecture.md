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
- Videos and files stay in R2. The app checks permission and passes the bytes through; it never stores them.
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
| Nightly copy to R2 | – | The free database plan keeps no backups | `BACKUPS_ENABLED=false` |
| One switch of the domain | moving page by page | The owner allows 30 minutes; two apps behind one address is the riskier way | `docs/deploy.md`, Going back |

## What may be kept, and where

| Answer | Kept by |
|---|---|
| Scripts, styles, fonts, player (name contains a hash or version) | everyone, one year |
| Course covers | everyone, one year; a new cover gets a new name |
| Pictures and films of "What's new" (`/news/<random name>`) | everyone, one year; the text only for those who are signed in |
| Pictures in messages to many (`/mail/<random name>`) | everyone, one year; other sites may show them, because mail programs do |
| Icons, built-in pictures | everyone, one week |
| Pages and their data | nobody |
| Playlists, video keys, files, search index, answers to actions | nobody (`no-store`) |
| Catalogue and settings | the server's memory, for seconds; the same for every visitor |
| Service worker | only offline: one page without personal content |

## Data the new app adds
Collections `ratelimits`, `paymentrequests`, `searchmisses`, `searchvectors`; new optional fields on users, lecture progress and
courses; settings `privacy` and `news`, and under `main` `coversOn`, `creditText`, `creditUrl`. Nothing is renamed or removed, so the Express app runs on the same database.

`housekeeping` deletes: closed support tickets after 180 days, unfinished uploads, unread search phrases after 90 days, copies of
the database after 14 days, files of earlier "What's new" windows after a day.

## Limits worth knowing (Cloudflare Free)
| | Allowed | Our use |
|---|---|---|
| Requests a day | 100,000 | About 48 for a student's tour of the app; each 6 seconds of video is one |
| Object time a day | 13,000 GB-s | about 11,060 if someone is there all 24 hours |
| Outside addresses in one call | 50 | push in batches of 40 |
| Search by meaning | 10,000 neurons a day | one short question each; search by words goes on without it |

Real traffic fits: in December 2026 the app sent 4 to 8 GB a day, which is roughly 4,000 to 8,000 pieces of video (an estimate from
bytes; Render does not keep the number of requests). If it ever grows more than tenfold, Cloudflare answers with an error until
midnight UTC. The paid plan (5 dollars a month) has 10 million requests a month and more object time.
