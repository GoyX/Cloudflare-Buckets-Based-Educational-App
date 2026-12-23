/**
 * Photographs every screen and weighs what each one downloads.
 *   node tests/local/shoot.js <folder> [address]     (without an address, today's Express app is started; "next" starts the new one)
 * The pictures are the visual reference for the migration. They are not committed: this command remakes
 * them from any version of the app.
 */
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");
const { startWorld } = require("./world.js");
const screens = require("./pages.js");
const { USERS, PASSWORD } = require("./seed.js");

const SIZES = { phone: { width: 390, height: 844 }, tablet: { width: 820, height: 1180 }, desktop: { width: 1440, height: 900 } };
const VIEWS = [["phone", "light"], ["phone", "dark"], ["tablet", "light"], ["desktop", "light"], ["desktop", "dark"]];

const signIn = async (browser, base, account) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${base}/login`);
  await page.fill('[name="email"]', USERS[account].email);
  await page.fill('[name="password"]', PASSWORD);
  await Promise.all([page.waitForURL((url) => url.pathname !== "/login"), page.locator('main button[type="submit"]').first().click()]);
  const state = await context.storageState();
  await context.close();
  return state;
};

/** Bytes over the network for a first visit and for the next visit with a warm cache. */
const weigh = async (context, address) => {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  const total = { html: 0, all: 0, requests: 0 };
  const kinds = new Map();
  cdp.on("Network.responseReceived", (e) => kinds.set(e.requestId, e));
  // A page sent in pieces reports 0 at the end, so the pieces are added up as well.
  const pieces = new Map();
  cdp.on("Network.dataReceived", (e) => pieces.set(e.requestId, (pieces.get(e.requestId) ?? 0) + e.encodedDataLength));
  cdp.on("Network.loadingFinished", (e) => {
    const r = kinds.get(e.requestId);
    e.encodedDataLength = Math.max(e.encodedDataLength, pieces.get(e.requestId) ?? 0);
    if (!r || /\/stream\//.test(r.response.url)) return;
    total.all += e.encodedDataLength;
    if (e.encodedDataLength) total.requests += 1;
    if (r.type === "Document") total.html += e.encodedDataLength;
  });
  const visit = async () => {
    Object.assign(total, { html: 0, all: 0, requests: 0 });
    await page.goto(address, { waitUntil: "load" });
    await page.waitForTimeout(600);
    return { ...total };
  };
  const first = await visit();
  const again = await visit();
  await page.close();
  return { first, again };
};

const main = async () => {
  const [folder, address] = process.argv.slice(2);
  fs.mkdirSync(folder, { recursive: true });
  const next = address === "next";
  const only = new RegExp(process.env.ONLY || "."); // ONLY=watch: just those screens
  const pages = [...screens.pages, ...(next ? screens.added : [])].filter(([name]) => only.test(name));
  const world = address && !next ? null : await startWorld();
  const base = world ? await (next ? world.startNext({ RATE_LIMIT_ENABLED: "false" }) : world.startExpress({ RATE_LIMIT_ENABLED: "false" })) : address;
  const browser = await chromium.launch();
  const problems = [];
  const sizes = {};
  try {
    const states = { null: undefined };
    for (const account of new Set(pages.map(([, a]) => a).filter(Boolean))) states[account] = await signIn(browser, base, account);
    const jobs = [...VIEWS.map((view) => async () => {
      const [size, colorScheme] = view;
      for (const account of Object.keys(states)) {
        const context = await browser.newContext({ viewport: SIZES[size], colorScheme, storageState: states[account], reducedMotion: "reduce", locale: "ar" });
        for (const [name, who, url, prepare] of pages.filter(([, a]) => String(a) === account)) {
          const page = await context.newPage();
          page.on("pageerror", (e) => problems.push(`${name}: ${e.message}`));
          const answer = await page.goto(base + url, { waitUntil: "load" });
          if (answer.status() !== (name === "guest-not-found" ? 404 : 200)) problems.push(`${name}: status ${answer.status()}`);
          if (new URL(page.url()).pathname !== new URL(base + url).pathname && !url.startsWith("/watch/")) problems.push(`${name}: ended at ${page.url()}`);
          if (prepare) await prepare(page);
          await page.waitForTimeout(/watch/.test(name) ? 1500 : 250);
          await page.screenshot({ path: path.join(folder, `${name}--${size}-${colorScheme}.png`), fullPage: true });
          const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
          if (wide > 0) problems.push(`${name} ${size}: ${wide}px wider than the screen`);
          await page.close();
        }
        await context.close();
      }
    }), async () => {
      for (const [name, account, url] of pages) {
        const context = await browser.newContext({ viewport: SIZES.phone, storageState: states[account] });
        sizes[name] = await weigh(context, base + url);
        await context.close();
      }
    }];
    await Promise.all(jobs.map((job) => job()));
  } finally {
    await browser.close();
    if (world) world.stop();
  }
  const kb = (n) => (n / 1024).toFixed(1);
  const table = ["page | first visit KB (requests) | next visit KB (requests) | HTML KB", ...Object.entries(sizes).map(([name, s]) => `${name} | ${kb(s.first.all)} (${s.first.requests}) | ${kb(s.again.all)} (${s.again.requests}) | ${kb(s.first.html)}`)].join("\n");
  fs.writeFileSync(path.join(folder, "sizes.txt"), `${table}\n`);
  console.log(table);
  console.log([...new Set(problems)].join("\n") || "no page errors, nothing wider than the screen");
};
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
