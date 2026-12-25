/**
 * Draws hero.html frame by frame and makes hero.gif of it.
 *   node docs/whats-new/admins/render.mjs [folder for a contact sheet instead of the GIF]
 * Needs Playwright's Chromium and ffmpeg. The page uses the app's real stylesheets, fonts and icons, so after a change to
 * those it only has to be run again.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const here = fileURLToPath(new URL(".", import.meta.url));
const web = join(here, "../../../web");
const FPS = 15, PAGES = 4;
const sheet = process.argv[2];

const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
const place = (path) => (path === "/" ? join(here, "hero.html") : path.startsWith("/css/") ? join(web, "ui/styles", path.slice(5)) : path === "/icons.svg" ? join(web, "ui/icons.svg") : join(web, "public", path));
const server = createServer((req, res) => {
  const file = place(new URL(req.url, "http://x").pathname);
  try { const body = readFileSync(file); res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(body); } catch { res.writeHead(404).end(); }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const frames = mkdtempSync(join(tmpdir(), "hero-"));
const browser = await chromium.launch();
try {
  let count = 0;
  await Promise.all(Array.from({ length: PAGES }, async (_, k) => {
    const page = await browser.newPage({ viewport: { width: 640, height: 400 }, colorScheme: "light" });
    page.on("pageerror", (error) => { throw error; });
    page.on("response", (r) => { if (r.status() >= 400 && !r.url().endsWith("favicon.ico")) throw new Error(`missing: ${r.url()}`); });
    await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: "networkidle" });
    // Fonts load when first used; every scene is hidden until its turn.
    await page.evaluate(() => Promise.all([...document.fonts].map((font) => font.load())));
    count = Math.round((await page.evaluate(() => window.film.seconds)) * FPS);
    for (let n = k; n < count; n += PAGES) {
      await page.evaluate((t) => window.draw(t), n / FPS);
      await page.screenshot({ path: join(frames, `${String(n).padStart(4, "0")}.png`) });
    }
  }));
  const input = ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(frames, "%04d.png")];
  if (sheet) {
    execFileSync("ffmpeg", [...input, "-vf", "select=not(mod(n\\,11)),scale=480:-1,tile=5x4:padding=6", "-fps_mode", "passthrough", join(sheet, "sheet%d.png")]);
  } else {
    // One palette for the whole film: no shift of colour between scenes. Small ordered dither keeps still areas still.
    const gif = join(here, "hero.gif");
    execFileSync("ffmpeg", [...input, "-filter_complex", "split[a][b];[a]palettegen=max_colors=256:stats_mode=full:reserve_transparent=1[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle", "-loop", "0", gif]);
    console.log(`${count} frames, ${(count / FPS).toFixed(1)} s, ${(statSync(gif).size / 1048576).toFixed(2)} MB`);
  }
} finally {
  await browser.close();
  server.close();
  rmSync(frames, { recursive: true, force: true });
}
