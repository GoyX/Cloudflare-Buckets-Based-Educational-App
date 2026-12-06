# Performance notes — v3

Your update already did the big wins (compression, immutable asset caching, hand-written 9 KB-brotli CSS, `<img>` with
lazy/`fetchpriority`, batched view counter, session cache, keep-alive tuning, no dead service worker). v3 deliberately does
**not** redo those. What it adds, **measured from the files** (no browser/Lighthouse available here):

| Change | Effect |
|---|---|
| Google Fonts → self-hosted (Arabic + Latin subsets, 4 + 3 weights, woff2) | removes 2 third-party origins (CSS on `fonts.googleapis.com` → files on `fonts.gstatic.com`: two extra DNS+TLS handshakes **in the render path**) and sends no visitor IP to Google. `fonts.css` is 8.7 KB raw / **0.7 KB brotli**; one weight/subset is 10–46 KB; the Arabic-400 font is preloaded. All 14 files together are 334 KB but pages only fetch what they use. |
| Video player: floating jsDelivr URL → vendored `@videojs/cdn@10.7.0` | removes a third-party dependency (and a path that doesn't exist in stable releases); cached `immutable` for a year; the 1.09 MB closure loads only on `/watch`. |
| jQuery CDN → vendored 3.7.1 (admin add-course page only) | no third-party request; 87 KB, admin page only. |
| Thumbnails → WebP 1280 + 480 with `srcset`/`sizes` | new uploads are re-encoded and capped at 1280 px wide plus a 480 px variant for cards (test: the stored file is smaller than the upload; I did not benchmark real photographs, so measure with your own images). Legacy images are untouched. |
| Cache policy for fonts/vendor `immutable`; HTML `private, no-cache`; token pages `no-store` | fewer revalidations, correct privacy for per-user HTML |
| Global per-IP flood cap, beacon caps | protects CPU/DB from cheap abuse |
| Web Vitals RUM (`vitals.js`, 1.2 KB brotli → `/api/vitals`) | gives you real LCP/CLS/INP/FCP/TTFB per route in the logs (`"msg":"web_vital"`); never reports token pages |

First-party sizes (raw → brotli): `ohs.css` 39.2 KB → 9.3 KB · `app.js` 13.2 KB → 4.3 KB · `vitals.js` 3.0 KB → 1.2 KB.

**Not done (and why):** service worker (you removed the old one on purpose; a conservative one is easy to add later);
FlyonUI/Tailwind pipeline is unused by any page; jQuery→vanilla port of the admin page; `font-display` is `swap` (already in the generated CSS).
**Verify after deploy:** Lighthouse mobile on `/`, `/courses`, `/watch/…`; targets LCP < 2.5 s, CLS < 0.1, INP < 200 ms; compare with the `web_vital` log lines.
