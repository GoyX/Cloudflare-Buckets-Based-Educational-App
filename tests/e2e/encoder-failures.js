/**
 * New lectures made by the browser when things go wrong: closed tabs, lost networks, crashes, faulty drivers, bad files.
 * Run: npm run test:e2e   (see admin.js for what it needs)
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { at, problems, films, film, COURSE, enter, signIn, tab, choose, send, row, step, lectures, lecture, uploads, pieces, eventually, inspect, likeness } = require("../local/making.js");

test("a closed tab: the next one goes on with what is missing, and never sends a piece twice", async () => {
  const page = await enter("admin");
  film("Closed", 60);
  let let_through = 4;
  await page.context().route(/seg_\d+\.ts/, async (route) => { if (let_through-- > 0) await route.continue(); else await new Promise(() => {}); });
  await send(page, films.Closed);
  const draft = await eventually(() => uploads().findOne({ title: "Closed", plan: { $exists: true } }));
  assert.ok(await eventually(() => pieces(draft._id).length === 4));
  assert.equal(await lecture("Closed"), undefined, "nothing is shown before it is whole");
  const stored = new Map(pieces(draft._id).map(([key, o]) => [key, o.at]));
  await page.close({ runBeforeUnload: false });
  await page.context().unroute(/seg_\d+\.ts/);

  const next = await tab(page.context());
  await next.goto(`${at.base}/dashboard`);
  await step(next, "Closed", "open");
  const pick = async (file) => { const [window] = await Promise.all([next.waitForEvent("filechooser"), row(next, "Closed").locator(".dl-act.is-text").click()]); await window.setFiles(file); };
  await pick(film("Other", 8));
  await step(next, "Closed", "failed");
  assert.match(await row(next, "Closed").locator(".dl-status").innerText(), /ملف مختلف/);
  await pick(films.Closed);
  await step(next, "Closed", "done");
  for (const [key, when] of stored) assert.equal(at.world.s3.objects.get(key).at, when, "what was there is not sent again");
  const seen = inspect(await lecture("Closed"), "480p");
  assert.deepEqual([seen.said, seen.frames], ["", 1500]);
  assert.notEqual(seen.picture.color_range, "pc", "made the quick way: only pictures that were drawn first have the wide range");
  assert.ok(seen.times.every((t, i) => !i || Math.abs(t - seen.times[i - 1] - 0.04) < 0.002));
  await next.context().close();
});

test("where the browser remembers the file, one press is enough to go on", async () => {
  film("Remembered", 40);
  const page = await enter("admin", (context) => context.addInitScript(() => {
    window.showOpenFilePicker = async () => { const handle = await (await navigator.storage.getDirectory()).getFileHandle("Remembered.mp4"); return [handle]; };
    // Files of this private store are always allowed; a real one asks first.
    FileSystemFileHandle.prototype.queryPermission = async () => (window.allowed ? "granted" : "prompt");
    FileSystemFileHandle.prototype.requestPermission = async () => { window.allowed = true; return "granted"; };
  }));
  await page.evaluate(async (data) => { const file = await (await navigator.storage.getDirectory()).getFileHandle("Remembered.mp4", { create: true }); const to = await file.createWritable(); await to.write(Uint8Array.from(atob(data), (c) => c.charCodeAt(0))); await to.close(); }, fs.readFileSync(films.Remembered).toString("base64"));
  await page.context().route(/seg_\d+\.ts/, () => new Promise(() => {}));
  await page.goto(`${at.base}/manage/${COURSE}`);
  // Older versions end altogether when a private window, as this one is, opens a remembered file: there nothing may be remembered.
  const able = Number(page.context().browser().version().split(".")[0]) >= 158;
  if (able) await page.locator("#add-videos button[type=button]").click(); else await choose(page, films.Remembered);
  await page.locator("#add-videos button[type=submit]").click();
  await eventually(() => uploads().findOne({ title: "Remembered", plan: { $exists: true } }));
  await page.waitForTimeout(500);
  await page.context().unroute(/seg_\d+\.ts/);
  page.on("dialog", (dialog) => dialog.accept()); // "leave this page?"
  await page.reload();
  await step(page, "Remembered", "open");
  if (able) await row(page, "Remembered").getByRole("button", { name: "متابعة" }).click();
  else {
    const [window] = await Promise.all([page.waitForEvent("filechooser"), row(page, "Remembered").getByRole("button", { name: "اختيار الملف" }).click()]);
    await window.setFiles(films.Remembered);
  }
  await step(page, "Remembered", "done");
  assert.ok(await lecture("Remembered"));
  await page.context().close();
});

test("without a network it waits, says so, and goes on by itself; a storage that fails is asked again", async () => {
  const page = await enter();
  let down = false, faults = 6;
  await page.context().route(/seg_\d+\.ts|\/admin\/videos\//, (route) => (down ? route.abort("internetdisconnected") : route.request().method() === "PUT" && faults-- > 0 ? route.fulfill({ status: 503, headers: { "access-control-allow-origin": "*" } }) : route.continue()));
  await send(page, film("Offline", 60));
  const draft = await eventually(() => uploads().findOne({ title: "Offline" }));
  await eventually(() => pieces(draft._id).length >= 1, 25_000);
  down = true;
  await row(page, "Offline").locator(".dl-status", { hasText: "لا يوجد اتصال" }).waitFor();
  await page.waitForTimeout(2500);
  down = false;
  await page.evaluate(() => dispatchEvent(new Event("online")));
  await step(page, "Offline", "done");
  assert.equal(inspect(await lecture("Offline"), "480p").frames, 1500);
  await page.context().close();
});

test("a network that does not let the storage through: the pieces go through the app", async () => {
  const page = await enter();
  const storage = new URL(at.world.s3.url).origin;
  await page.context().route((url) => url.origin === storage, (route) => route.abort("connectionrefused"));
  await send(page, film("Detour", 14));
  await step(page, "Detour", "done");
  assert.equal(inspect(await lecture("Detour"), "original").frames, 350);
  await page.context().close();
});

test("the encoder's thread dies: a new one takes over, and the page stays usable", async () => {
  const page = await enter("admin", (context) => context.addInitScript(() => { const Real = Worker; window.made = []; window.Worker = class extends Real { constructor(...a) { super(...a); window.made.push(this); } }; }));
  let hold = true;
  await page.context().route(/seg_\d+\.ts/, async (route) => { while (hold) await new Promise((r) => setTimeout(r, 50)); await route.continue().catch(() => {}); });
  await send(page, film("Crash", 40));
  await eventually(() => uploads().findOne({ title: "Crash", plan: { $exists: true } }));
  await page.evaluate(() => { const worker = window.made.at(-1); worker.terminate(); worker.dispatchEvent(new Event("error", { cancelable: true })); });
  hold = false;
  await step(page, "Crash", "done");
  assert.equal(await page.evaluate(() => window.made.length), 2);
  assert.equal((await lectures()).filter((v) => v.title === "Crash").length, 1, "shown once");
  await page.context().close();
});

test("a graphics card that fails or draws nonsense is left for the processor", async () => {
  // There is none on this computer, so one is made up: it says yes to everything, and its pictures are grey.
  const page = await enter("admin", async (context) => {
    await context.route(/\/encoder\/encoder-/, async (route) => {
      const answer = await route.fetch();
      const fake = `
        const Real = VideoEncoder; let made = 0;
        self.VideoEncoder = class extends Real {
          static async isConfigSupported(c) { return c.hardwareAcceleration === "prefer-hardware" ? { supported: true, config: c } : Real.isConfigSupported(c); }
          configure(c) { this.fake = c.hardwareAcceleration === "prefer-hardware"; if (this.fake) this.kind = made++; super.configure(this.fake ? { ...c, hardwareAcceleration: "no-preference" } : c); }
          encode(frame, o) { if (!this.fake) return super.encode(frame, o); if (this.kind === 0) throw new DOMException("the driver is gone", "OperationError"); const { codedWidth: w, codedHeight: h } = frame; const wrong = new VideoFrame(new Uint8Array(w * h * 1.5).fill(20), { format: "I420", codedWidth: w, codedHeight: h, timestamp: frame.timestamp }); super.encode(wrong, o); wrong.close(); }
        };\n`;
      await route.fulfill({ response: answer, body: fake + (await answer.text()) });
    });
  });
  await send(page, film("Driver", 14));
  await step(page, "Driver", "done");
  const seen = inspect(await lecture("Driver"), "480p");
  assert.equal(seen.frames, 350);
  assert.ok(likeness(seen, films.Driver) > 0.93, "the picture is the right one");
  await page.context().close();
});

test("what is not a video, is damaged or was taken away is explained, and the others go on", async () => {
  const nothing = path.join(at.dir, "Text.mp4");
  fs.writeFileSync(nothing, "this is not a video".repeat(1000));
  const page = await enter();
  await send(page, nothing, film("Good", 8));
  await step(page, "Text", "failed");
  assert.match(await row(page, "Text").locator(".dl-status").innerText(), /على فيديو يمكن/);
  await step(page, "Good", "done");
  const id = (await uploads().findOne({ title: "Text" }))._id;
  await row(page, "Text").locator("button.dl-act:not(.is-text)").click();
  await page.locator(".window-ask button[value=yes]").click();
  assert.ok(await eventually(async () => (await uploads().findOne({ _id: id }))?.state === "dropped"));
  await page.context().close();
});

test("signed out on the way: it waits, and goes on by itself once the admin has signed in anywhere", async () => {
  const page = await enter();
  let slow = true;
  await page.context().route(/seg_\d+\.ts/, async (route) => { while (slow) await new Promise((r) => setTimeout(r, 100)); await route.continue().catch(() => {}); });
  await send(page, film("Session", 30));
  const draft = await eventually(() => uploads().findOne({ title: "Session", plan: { $exists: true } }));
  await page.context().clearCookies();
  slow = false;
  await row(page, "Session").locator(".dl-status", { hasText: "انتهت الجلسة" }).waitFor();
  await row(page, "Session").getByRole("link", { name: "تسجيل الدخول" }).waitFor();
  assert.equal((await uploads().findOne({ _id: draft._id })).state, "open");
  const other = await tab(page.context());
  await signIn(other, "admin");
  await step(page, "Session", "done");
  assert.equal((await lecture("Session")).videoId, draft._id);
  await page.context().close();
});

test("a storage that refuses for a while: it stops, says so, and tries again without anybody pressing anything", async () => {
  const page = await enter();
  let refuse = true;
  await page.context().route(/seg_\d+\.ts/, (route) => (refuse && route.request().method() === "PUT" ? route.fulfill({ status: 403, headers: { "access-control-allow-origin": "*" } }) : route.continue()));
  await send(page, film("Patient", 12));
  await row(page, "Patient").locator(".dl-status", { hasText: "ستُعاد المحاولة تلقائياً" }).waitFor({ timeout: 45_000 });
  assert.equal(await row(page, "Patient").getAttribute("data-step"), "failed");
  refuse = false;
  await step(page, "Patient", "done");
  assert.ok(await lecture("Patient"));
  await page.context().close();
});

test("a closed tab forgets no chosen lecture, also not one that was still waiting", async () => {
  const page = await enter();
  await page.context().route(/seg_\d+\.ts/, () => new Promise(() => {}));
  await send(page, film("First", 30), film("Second", 8), film("Third", 9));
  await eventually(async () => (await uploads().countDocuments({ title: { $in: ["First", "Second", "Third"] } })) === 3);
  await page.close();
  const next = await tab(page.context());
  await next.goto(`${at.base}/dashboard`);
  for (const title of ["First", "Second", "Third"]) await step(next, title, "open");
  await uploads().updateMany({ title: { $in: ["First", "Second", "Third"] } }, { $set: { state: "dropped" } });
  await next.context().close();
});

test("nothing went wrong unseen", () => assert.deepEqual(problems, []));
