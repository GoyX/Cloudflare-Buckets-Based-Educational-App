# Performance Report — OHS Academy

Skill applied: **web-performance-optimization** (`performance` pack). The skill is front-end oriented; this app is server-rendered EJS + a little vanilla JS, so the relevant techniques were applied and the React/webpack-specific ones (code splitting, lazy components, bundle analyzer) were **not applicable**.

## What was measured here vs. what was not

| Kind | Status |
|---|---|
| File sizes and transfer bytes (below) | **Measured** from the actual files (brotli at the server's quality 4) |
| Query counts / write counts / headers / compression negotiation | **Measured by tests** (`tests/performance.test.js`, 10 tests) |
| LCP / CLS / INP / TTFB, Lighthouse score, real-device timings | **Not measured** — no browser in the sandbox. The RUM collector (`ui.js` → `/api/vitals`) is shipped so you get field data after deploy. |

## Results

### Transfer on the home page (own origin)
| Resource | v1 (served uncompressed) | v2 (brotli) |
|---|---:|---:|
| `styles/build.css` | 161,974 | 20,377 |
| `js/flyonui.js` | 270,494 | 59,169 |
| `js/ui.js` (replaces loader/navbar/service-worker/index scripts) | 970 + dead SW | 2,287 |
| `css/home.css` + `css/navbar.css` (merged into build.css) | 1,005 | — |
| `icons/favicon.svg` linked in `<head>` of every page | **1,761,175** | removed (PNG/ICO icons remain) |
| `manifest.json` | 496 | 277 |
| **Total** | **2,196,114** | **82,110 (−96.3 %)** |

Third-party origins on first paint: **4 → 1** (Google Fonts CSS that no `font-family` rule used, Font Awesome kit with zero icon usages, a second Flaticon sheet whose `fi-rr-*` icons are never used, → only the solid-rounded Flaticon sheet remains). jQuery (90 KB) removed from the add-course page and the watch page (it only drove a chapter toggle and the form builder). Requests for the home page ≈ 14 → ≈ 7 (static count of `<link>`/`<script>`).

### Server/DB behaviour (tests)
| Change | Before | After |
|---|---|---|
| Home page catalog read | loads **all** courses, un-`lean()`ed, to show the last one; re-queried every request | 1 `findOne` (newest) cached 30 s; invalidated on admin changes |
| Page-view counter | 1 upsert on a single hot document **per GET** | in-memory batch, 1 `$inc` per 15 s (test: 25 views → 0 writes → 1 write on flush) |
| Session validation | 2 DB queries per authenticated request **and per HLS segment** | cached 10 s: test 20 requests → 1 session lookup (revocation/block purges instantly on this instance) |
| Profile page | loads every chapter/video/quality of every owned course | `$slice:1` projection |
| Compression | none | brotli/gzip for HTML/CSS/JS/JSON (not applied to media) |
| HLS segments | `no-store` (every seek/replay re-hits server + DB + R2) | `private, max-age=600` (safe: segments are AES-encrypted and the key stays `no-store`) |
| Course thumbnails | original upload (≤5 MB) served to render ≤160 px cards | WebP 1280 w + 480 w (`srcset`), EXIF stripped; sample 2000×1200 PNG → WebP |

### Caching strategy
- Assets are referenced as `/path?v=<sha256-10>` → `Cache-Control: public, max-age=31536000, immutable` (also `/js/vendor/*` and `/uploads/*`, whose names are random/content-addressed).
- Unversioned static: `max-age=0, must-revalidate`; icons: 1 day + SWR.
- HTML: `private, no-cache`; auth/credential pages and anything with tokens in the URL: `no-store`.
- Service worker (`/sw.js`, root scope, `no-cache`): HTML network-first → `/offline`; static assets stale-while-revalidate with size cap; **never** intercepts `/stream`, `/admin`, auth flows, non-GET, `Range`, or `no-store` responses. The v1 worker (cache-first for *everything*, including the AES key, never registered) was dead code and removed.

### Image/CLS/LCP hygiene
Hero/cards switched from CSS `background-image` (not discoverable by the preload scanner, no intrinsic size) to `<img>` with `width/height`, `srcset`, `decoding=async`, `fetchpriority=high` for the LCP hero and `loading=lazy` for cards. The player reserves its box via the vendor `global.css`.

### Misc
`keepAliveTimeout=65 s` (avoids sporadic 502s behind load balancers), `server.headersTimeout`, graceful shutdown; `start` no longer runs `nodemon`; fixed a latent bug (confirmed by rendering the original template: `user is not defined`) that made `/offline` always fall into the error page, so it could never serve as an offline fallback.

## Skill techniques considered and **not** applied (with reason)
| Technique | Reason |
|---|---|
| Code splitting / dynamic `import()` of app code | No bundler; pages already ship ~6 KB of own JS. FlyonUI (59 KB br) is only on home/profile and `defer`red. |
| Self-host/subset icon font | Flaticon UIcons licence is non-transferable and attribution-bound; not redistributed. See residual R-5. |
| Cairo/Montserrat web fonts | Loaded in v1 but referenced by no CSS rule → removed (no visual change). If you *want* Cairo, self-host a Latin+Arabic subset with `font-display:swap` and preload one weight. |
| Precompressed static files / CDN | `compression` is adequate at this scale; front with Cloudflare for edge Brotli-11 + caching when traffic grows. |

## How to verify after deploy
1. Lighthouse (mobile) on `/`, `/courses`, `/course/:id`, `/watch/...`; budget suggestion: LCP < 2.5 s, CLS < 0.1, INP < 200 ms, JS < 100 KB br on public pages.
2. Query logs: `{"msg":"web_vital"}` lines (LCP/CLS/INP/FCP/TTFB per normalised route; reset/verify pages are excluded client- and server-side).
3. In DevTools → Application: service worker active, `/offline` precached; Network → "Disable cache" off: second load should be mostly `(disk cache)`/304-free.
