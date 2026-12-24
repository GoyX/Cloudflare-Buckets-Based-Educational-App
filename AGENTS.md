# Working on this project

OHS Academy: an Arabic (right to left) and English course platform **for any subject**. Paying students use it every day,
mostly on phones with slow connections. Being correct matters more than being quick.

- `web/` is the app (Next.js). `src/` is the earlier Express app; it stays, unchanged, as the way back until it is retired.
- Read first: `docs/architecture.md`. Releasing: `docs/deploy.md`. Something is broken: `docs/runbooks.md`.

## The look is locked
The visual identity does not change. No new colours, fonts, radii, shadows, gradients, blur, illustrations or library
styles. `web/ui/styles/ohs.css` holds the tokens; everything else uses only them, and `tests/design.test.mjs` fails
otherwise. A clash between the look and accessibility is solved with existing tokens, or shown to the owner first.
No landing page, hero or marketing copy on the home page. (The slides at its top are the owner's own wish and content: without one, nothing is drawn.)

## Never
- Move, rename, copy or re-encode stored videos and files, or change their object names.
- "Tidy" `R2_ENDPOINT` (it may end with the bucket's name; stored videos depend on it).
- Change `PRIVATE_KEY`, the cookie `toJtkn` or its contents, the manifest's `id`, a student's `userId`, or a public address
  without a permanent redirect.
- Cache anything private: pages, their data, playlists, keys, files, answers of the app.
- Add `'unsafe-inline'` to scripts, or rely on a layout, hidden button or `front.ts` for permission.
- Put a secret, e-mail address or name of a student in code, tests, logs or documents. **This repository is public.**
- Skip, weaken or delete a test to get a green result.
- Add payments, tracking, streaks, AI features, captions, offline video, lower video qualities or a paid service without a yes
  from the owner.

## How the code is arranged
- Permission and data live in `web/server/core/`: a function takes `ctx` first, starts with `must`, `mustAdmin` or
  `mustSuper`, and returns only the fields the screen needs. New ones are listed in `core/index.ts`.
- Whether a file may be opened is decided in one place: `core/files-policy.ts`.
- What differs between hosts lives only in `web/host/node.ts` and `web/host/worker.ts`.
- All words are in `web/text/`, in both languages. CSS uses logical properties (`inline-start`, not `left`).
- Database changes only add; the Express app must still be able to run on the same data.
- A new dependency needs a reason: size, upkeep, licence, and that it runs on Workers.

## Before you say it is done
```
npm test                                   # the earlier app, the look, push messages
npm run typecheck --prefix web
npm run build --prefix web && npm run test:contract -- next
npm run build:worker --prefix web && npm run test:contract -- worker
npm run test:search && npm run test:e2e && npm run test:access
```
They need MongoDB (`MONGOD=/path/to/mongod`), ffmpeg and Playwright's Chromium; `tests/local/README.md` explains the made-up
world they run in. For the browser tests on Workers: `E2E_APP=worker`.
