/**
 * How much a student's normal visit downloads: sign in once, then tap through the app as people do.
 *   node tests/local/tour.js            both apps, compressed KB without the video itself
 */
const { chromium } = require("playwright");
const { startWorld } = require("./world.js");
const { USERS, PASSWORD, idOf } = require("./seed.js");

const course = idOf("course-accounting");
const lecture = (n) => `/watch/${course}/${idOf(`lecture-accounting-0-${n}`)}`;
const STEPS = [["/", "home"], ["/courses", "courses"], [`/course/${course}`, "course"], [lecture(0), "lecture 1"], [lecture(1), "lecture 2"], [lecture(2), "lecture 3"], ["/", "home again"], ["/notifications", "notices"], ["/profile", "account"], ["/courses", "courses again"]];
const run = async (browser, base) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  const kinds = new Map(), pieces = new Map();
  let bytes = 0, requests = 0;
  cdp.on("Network.responseReceived", (e) => kinds.set(e.requestId, e.response.url));
  cdp.on("Network.dataReceived", (e) => pieces.set(e.requestId, (pieces.get(e.requestId) ?? 0) + e.encodedDataLength));
  cdp.on("Network.loadingFinished", (e) => {
    const size = Math.max(e.encodedDataLength, pieces.get(e.requestId) ?? 0);
    if (!size || !kinds.has(e.requestId) || /\/stream\//.test(kinds.get(e.requestId))) return;
    bytes += size; requests += 1;
  });
  const rows = [];
  const mark = async (name) => { await page.waitForTimeout(900); rows.push([name, bytes, requests]); bytes = 0; requests = 0; };
  await page.goto(`${base}/login`);
  await mark("sign-in page");
  await page.fill('[name="email"]', USERS.student.email);
  await page.fill('[name="password"]', PASSWORD);
  await Promise.all([page.waitForURL((url) => url.pathname === "/"), page.locator('main button[type="submit"]').first().click()]);
  await mark("signed in");
  for (const [url, name] of STEPS) {
    // A tap on a link to that page, wherever it is drawn: the way people move, without needing it in view.
    const link = page.locator(`a[href="${url}"]`).first();
    if (await link.count()) await link.evaluate((a) => { a.dispatchEvent(new PointerEvent("pointerenter")); a.click(); }); else await page.goto(base + url);
    await page.waitForURL((u) => u.pathname === url);
    await mark(name);
  }
  await context.close();
  return rows;
};
const main = async () => {
  const world = await startWorld();
  const browser = await chromium.launch();
  try {
    const bases = await Promise.all([world.startExpress({ RATE_LIMIT_ENABLED: "false" }), world.startNext({ RATE_LIMIT_ENABLED: "false" })]);
    const results = [];
    for (const base of bases) results.push(await run(browser, base));
    const [old, now] = results;
    const kb = (n) => (n / 1024).toFixed(1).padStart(7);
    console.log("step | today KB (requests) | new KB (requests)");
    old.forEach(([name, b, r], i) => console.log(`${name.padEnd(14)} | ${kb(b)} (${r}) | ${kb(now[i][1])} (${now[i][2]})`));
    const sum = (rows, i, from = 0) => rows.slice(from).reduce((n, row) => n + row[i], 0);
    console.log(`${"all".padEnd(14)} | ${kb(sum(old, 1))} (${sum(old, 2)}) | ${kb(sum(now, 1))} (${sum(now, 2)})`);
  } finally { await browser.close(); world.stop(); }
};
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
