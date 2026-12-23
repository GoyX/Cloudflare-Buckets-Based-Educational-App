/**
 * Every screen, checked for people who see, read or tap less well: axe's WCAG 2.2 AA rules in both languages and
 * both colour modes, text at twice the size, a narrow 320-pixel screen, and touch targets. Run: npm run test:access
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const { chromium } = require("playwright");
const { startWorld } = require("../local/world.js");
const { USERS, PASSWORD } = require("../local/seed.js");
const { pages, added } = require("../local/pages.js");

const AXE = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const only = process.env.ONLY && new RegExp(process.env.ONLY);
const screens = [...pages, ...added].filter(([name]) => name !== "guest-offline" && (!only || only.test(name)));
let world, base, browser;
const signedIn = new Map([[null, undefined]]);
before(async () => {
  world = await startWorld();
  [base, browser] = await Promise.all([world.start(process.env.E2E_APP || "next", { RATE_LIMIT_ENABLED: "false" }), chromium.launch()]);
  for (const who of new Set(screens.map(([, who]) => who).filter(Boolean))) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${base}/login`);
    await page.fill('[name="email"]', USERS[who].email);
    await page.fill('[name="password"]', PASSWORD);
    await Promise.all([page.waitForURL((url) => url.pathname !== "/login"), page.locator('main button[type="submit"]').first().click()]);
    signedIn.set(who, await context.storageState());
    await context.close();
  }
}, { timeout: 90_000 });
after(async () => { await browser?.close(); world?.stop(); });

const VIEWS = {
  "phone, light, Arabic": { viewport: { width: 390, height: 844 }, hasTouch: true, colorScheme: "light", lang: "ar" },
  "desktop, dark, English": { viewport: { width: 1280, height: 900 }, colorScheme: "dark", lang: "en" },
  "tablet, dark, Arabic": { viewport: { width: 820, height: 1180 }, hasTouch: true, colorScheme: "dark", lang: "ar" },
  "narrow, light, English": { viewport: { width: 320, height: 640 }, hasTouch: true, colorScheme: "light", lang: "en" },
  "twice the text size": { viewport: { width: 390, height: 844 }, hasTouch: true, colorScheme: "light", lang: "ar", big: true },
};
/** Runs in the page: what sticks out, what is cut off, and which controls are smaller than 24 px (WCAG) or, for a finger, 44 px. */
const measure = (touch) => {
  const found = [];
  const name = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${typeof el.className === "string" && el.className ? `.${el.className.trim().split(/\s+/).join(".")}` : ""} "${(el.innerText || el.getAttribute("aria-label") || el.getAttribute("name") || "").trim().slice(0, 30)}"`;
  if (document.documentElement.scrollWidth > innerWidth + 1) {
    const wide = [...document.querySelectorAll("body *")].filter((el) => { const r = el.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || r.left < -1) && getComputedStyle(el).position !== "fixed"; });
    found.push(`wider than the screen by ${document.documentElement.scrollWidth - innerWidth}px: ${wide.filter((el) => ![...el.children].some((child) => wide.includes(child))).slice(0, 5).map(name).join(" · ")}`);
  }
  if (!touch) return found;
  for (const el of document.querySelectorAll('a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="tab"]')) {
    if (el.closest("video-player, .sr-only, [hidden]") || el.matches(".sr-only, [tabindex='-1']") || !el.checkVisibility({ visibilityProperty: true })) continue;
    if (el.matches("a, .link") && el.closest("p, li:not(:has(.row-link)), td, dd, span, .small") && getComputedStyle(el).display.startsWith("inline") && !el.matches(".btn, .chip, .doc-tool")) continue; // links inside a sentence
    let box = (el.matches('[type="checkbox"], [type="radio"]') ? el.closest("label") ?? el : el).getBoundingClientRect();
    if (box.width < 1 || box.bottom < 0) continue;
    let [w, h] = [box.width, box.height];
    // Some controls are larger for a finger than they look.
    const more = getComputedStyle(el.matches("input") ? el.closest("label") ?? el : el, "::after");
    if (more.content !== "none" && more.position === "absolute") { w = Math.max(w, parseFloat(more.width) || 0); h = Math.max(h, parseFloat(more.height) || 0); }
    if (Math.min(w, h) < 43.5) found.push(`small target ${Math.round(w)}×${Math.round(h)}: ${name(el)}`);
  }
  return found;
};

for (const [view, { lang, big, ...options }] of Object.entries(VIEWS)) {
  test(view, { timeout: 170_000 }, async () => {
    const wrong = [];
    const queue = [...screens];
    await Promise.all(Array.from({ length: 2 }, async () => {
      for (let next; (next = queue.shift()); ) {
        const [name, who, address, prepare] = next;
        const context = await browser.newContext({ ...options, storageState: signedIn.get(who), reducedMotion: "reduce", bypassCSP: true });
        await context.addCookies([{ name: "lang", value: lang, url: base }]);
        const page = await context.newPage();
        page.setDefaultTimeout(15_000);
        await page.goto(`${base}${address}`, { waitUntil: "load" });
        if (prepare) await prepare(page);
        if (big) await page.addStyleTag({ content: "html { font-size: 200% !important }" });
        await page.waitForFunction(() => !document.querySelector(".bones") && document.querySelector("h1"));
        await page.waitForTimeout(150);
        assert.equal(await page.getAttribute("html", "lang"), lang);
        wrong.push(...(await page.evaluate(measure, options.hasTouch && !big)).map((line) => `${name}: ${line}`));
        if (!big) {
          await page.evaluate(AXE);
          const { violations } = await page.evaluate(() => axe.run({ exclude: [["video-player"]] }, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"], resultTypes: ["violations"] }));
          for (const v of violations) for (const node of v.nodes.slice(0, 4)) wrong.push(`${name}: ${v.id} ${node.target.join(" ")} ${node.any[0]?.message ?? node.all[0]?.message ?? v.help}`.slice(0, 330));
        }
        await context.close();
      }
    }));
    assert.deepEqual(wrong, []);
  });
}
