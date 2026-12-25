/**
 * New lectures made by the admin's own browser: encoding, sending, publishing, settings, and what the server allows.
 * Run: npm run test:e2e   (see admin.js for what it needs)
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { PASSWORD, idOf } = require("../local/seed.js");
const { at, problems, films, film, COURSE, enter, tab, send, row, step, lectures, lecture, uploads, likeness, pieces, eventually, inspect } = require("../local/making.js");

test("chosen videos are encoded here, sent, and appear as lectures in their order; a student can watch them", async () => {
  const page = await enter();
  await send(page, film("Lecture 10", 9), film("Lecture 2", 26, { size: "1280x720" }));
  assert.match(await row(page, "Lecture 2").locator("[role=progressbar]").getAttribute("aria-valuemax"), /100/);
  await step(page, "Lecture 2", "done");
  await step(page, "Lecture 10", "done");
  const titles = (await lectures()).map((v) => v.title);
  assert.ok(titles.indexOf("Lecture 2") + 1 === titles.indexOf("Lecture 10"), `in the order of their numbers: ${titles}`);
  await page.locator("#content .lecture-row", { hasText: "Lecture 2" }).waitFor();

  const video = await lecture("Lecture 2");
  assert.equal(video.durationSeconds, 26);
  assert.deepEqual(video.qualities.map((q) => [q.label, q.resolution]), [["480p", "854x480"], ["original", "1280x720"]]);
  for (const label of ["480p", "original"]) {
    const seen = inspect(video, label);
    assert.equal(seen.said, "", `${label} is clean`);
    assert.equal(seen.frames, 26 * 25, `${label} has every picture once`);
    assert.ok(Math.abs(seen.seconds - 25.96) < 0.05);
    assert.ok(seen.times.every((t, i) => !i || Math.abs(t - seen.times[i - 1] - 0.04) < 0.002), `${label} has no gap where two pieces meet`);
    assert.equal(seen.sound.codec_name, "aac");
    assert.ok(seen.durations.every((d) => d <= 12.1));
    const ivs = seen.list.match(/IV=0x[0-9a-f]{32}/g);
    assert.equal(new Set(ivs).size, seen.durations.length, "every piece has its own starting value");
  }
  assert.ok(![...at.world.s3.objects].some(([key, o]) => key.includes(video.videoId) && o.body.includes(Buffer.from(video.keyHex, "hex"))), "the key is not in the storage");
  assert.equal((await uploads().findOne({ _id: video.videoId })).keyHex, undefined, "and is kept in one place only");

  await at.db.collection("users").updateOne({ _id: idOf("user-student") }, { $addToSet: { courses: COURSE } });
  const student = await enter("student");
  await student.goto(`${at.base}/watch/${COURSE}/${video._id}`);
  await student.locator("video").waitFor({ state: "attached" });
  assert.ok(await student.evaluate(async () => { const v = document.querySelector("hlsjs-video"); v.muted = true; await v.play().catch(() => {}); for (let i = 0; i < 100 && v.currentTime < 1; i++) await new Promise((r) => setTimeout(r, 100)); v.currentTime = 20; for (let i = 0; i < 100 && v.currentTime < 21; i++) await new Promise((r) => setTimeout(r, 100)); return v.currentTime >= 21; }), "it plays, also after a jump");
  await student.context().close();
  await page.context().close();
});

test("files that cannot be stored as they are: turned, 10-bit, other codecs, few key frames, a still screen, no sound", async () => {
  const h264 = ["-c:v", "libx264", "-preset", "ultrafast"];
  const upright = film("upright", 8);
  films.Turned = path.join(at.dir, "Turned.mp4");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-display_rotation", "90", "-i", upright, "-c", "copy", films.Turned]);
  film("Deep", 8, { video: [...h264, "-pix_fmt", "yuv420p10le"] });
  film("Vp8", 8, { video: ["-c:v", "libvpx", "-deadline", "realtime", "-cpu-used", "8", "-b:v", "1M"], audio: ["-c:a", "libopus"], ext: "webm" });
  film("Few keys", 26, { video: [...h264, "-g", "9999", "-pix_fmt", "yuv420p"] });
  film("Still", 30, { filter: "select='lt(t,3)+gt(t,22)'", video: [...h264, "-g", "9999", "-pix_fmt", "yuv420p", "-fps_mode", "vfr"] });
  film("Silent", 8, { audio: ["-an"] });
  const names = ["Turned", "Deep", "Vp8", "Few keys", "Still", "Silent"];
  const page = await enter();
  await send(page, ...names.map((n) => films[n]));
  for (const name of names) await step(page, name, "done");
  for (const name of names) for (const label of ["480p", "original"]) {
    const seen = inspect(await lecture(name), label);
    assert.equal(seen.said, "", name);
    assert.deepEqual([seen.picture.codec_name, seen.picture.pix_fmt], ["h264", ["Turned", "Deep"].includes(name) && seen.picture.pix_fmt === "yuvj420p" ? "yuvj420p" : "yuv420p"], name);
    assert.deepEqual([seen.picture.width, seen.picture.height], { "480p": [854, 480], original: [1280, 720] }[label].toSorted((a, b) => (name === "Turned" ? a - b : b - a)), name);
    assert.equal(seen.sound?.codec_name, name === "Silent" ? undefined : "aac", name);
    if (name !== "Still") assert.equal(seen.frames, name === "Few keys" ? 650 : 200, name);
    assert.ok(Math.max(...seen.durations) <= 12, name);
    if (label === "original" && name !== "Still") assert.ok(likeness(seen, films[name]) > 0.93, `${name} looks like its file: ${likeness(seen, films[name])}`);
  }
  await page.context().close();
});

test("a graphics card is used when there is one, by the way that is quicker on it", async () => {
  // There is none on this computer. This one says yes, notes what it is asked for, and lets the processor do the work.
  const page = await enter("admin", (context) => context.route(/\/encoder\/encoder-/, async (route) => {
    const answer = await route.fetch();
    const card = `const Real = VideoEncoder; self.VideoEncoder = class extends Real {
      static async isConfigSupported(c) { return c.hardwareAcceleration === "prefer-hardware" ? { supported: true, config: c } : Real.isConfigSupported(c); }
      configure(c) { console.log("asked for " + c.hardwareAcceleration); super.configure({ ...c, hardwareAcceleration: "no-preference" }); } };\n`;
    await route.fulfill({ response: answer, body: card + (await answer.text()) });
  }));
  const asked = [];
  page.on("console", (message) => { if (message.text().startsWith("asked for")) asked.push(message.text()); });
  await send(page, film("Card", 190, { rate: 5, video: ["-c:v", "libx264", "-preset", "ultrafast", "-g", "10", "-pix_fmt", "yuv420p"] }));
  await row(page, "Card").locator(".dl-status", { hasText: "بكرت الشاشة" }).waitFor();
  await step(page, "Card", "done");
  assert.ok(asked.length >= 3, "tried in two ways, then used");
  assert.ok(asked.every((text) => text === "asked for prefer-hardware"), `${asked}`);
  const seen = inspect(await lecture("Card"), "480p");
  assert.deepEqual([seen.said, seen.frames], ["", 950]);
  await page.context().close();
});

test("the super admin decides about size, picture and versions; what is refused leaves nothing behind", async () => {
  const boss = await enter("super");
  const save = async (change) => { await boss.goto("about:blank"); await boss.goto(`${at.base}/admin/settings#new-videos`); await change(boss.locator("#new-videos")); await boss.locator("#new-videos button[type=submit]").click(); await boss.locator(".toast, #new-videos #told", { hasText: /\S/ }).first().waitFor(); };
  await save(async (form) => { await form.locator("[name=original]").waitFor(); for (const name of ["original", "q480"]) await form.locator(`[name=${name}]`).uncheck({ force: true }); });
  assert.match(await boss.locator("#new-videos #told").innerText(), /نسخة واحدة على الأقل/);
  await save(async (form) => { await form.locator("[name=original]").waitFor(); await form.locator("[name=original]").uncheck({ force: true }); await form.locator("[name=q720]").check({ force: true }); await form.locator("[name=maxHeight]").selectOption("720"); await form.locator("[name=maxGb]").fill("2"); });
  assert.ok(await eventually(async () => (await at.db.collection("settings").findOne({ key: "video" }))?.maxGb === 2));
  const page = await enter();
  await page.waitForTimeout(process.env.E2E_APP === "worker" ? 15_500 : 0); // a second copy of the app may remember the old values for a moment
  await send(page, film("Big", 8, { size: "1920x1080" }));
  await page.locator("#add-videos", { hasText: "حتى 2 غيغابايت و720p" }).waitFor();
  await step(page, "Big", "done");
  assert.deepEqual((await lecture("Big")).qualities.map((q) => [q.label, q.resolution]), [["480p", "854x480"], ["720p", "1280x720"]]);
  await save(async (form) => { await form.locator("[name=original]").waitFor(); await form.locator("[name=over]").selectOption("refuse"); });
  await eventually(async () => (await at.db.collection("settings").findOne({ key: "video" }))?.over === "refuse");
  await page.waitForTimeout(process.env.E2E_APP === "worker" ? 15_500 : 0);
  await send(page, film("Bigger", 8, { size: "2560x1440" }));
  await step(page, "Bigger", "failed");
  assert.match(await row(page, "Bigger").locator(".dl-status").innerText(), /720p/);
  assert.equal((await uploads().findOne({ title: "Bigger" })).state, "dropped");
  await at.db.collection("settings").deleteOne({ key: "video" });
  await Promise.all([boss.context().close(), page.context().close()]);
});

test("the super admin stops new courses and new uploads; what has begun is finished, and its course cannot be deleted meanwhile", async (t) => {
  const boss = await enter("super");
  const allow = async (on) => {
    await boss.goto("about:blank"); // the same address with a # would not load the page anew
    await boss.goto(`${at.base}/admin/settings#features`);
    await boss.locator("#features[open] [name=coursesOpen]").waitFor(); // the page arrives in parts, and "force" does not wait for them to be shown
    for (const name of ["coursesOpen", "uploadsOpen", "filesOpen"]) await boss.locator(`#features [name=${name}]`).setChecked(on, { force: true });
    await boss.locator("#features button[type=submit]").click();
    assert.ok(await eventually(async () => { const row = await at.db.collection("settings").findOne({ key: "main" }); return row?.coursesOpen === on && row.uploadsOpen === on && row.filesOpen === on; }));
    await boss.waitForTimeout(process.env.E2E_APP === "worker" ? 15_500 : 0); // a second copy of the app may remember the old values for a moment
  };
  const page = await enter();
  // One is being made and one waits for its turn when it is switched off.
  let hold = true;
  t.after(() => { hold = false; }); // a failure here must not keep the other tests waiting
  await page.context().route(/seg_\d+\.ts/, async (route) => { while (hold) await new Promise((r) => setTimeout(r, 100)); await route.continue().catch(() => {}); });
  await send(page, film("Begun", 30), film("Chosen", 8));
  assert.ok(await eventually(async () => (await uploads().countDocuments({ title: { $in: ["Begun", "Chosen"] }, state: "open" })) === 2), "the server knows of both at once");
  const form = await tab(page.context());
  await form.goto(`${at.base}/admin/add-course`);
  await allow(false);

  const said = "متوقف";
  await form.fill("#courseTitle", "A course that is late");
  await form.fill("#courseDescription", "Written before it was switched off");
  await form.fill("#courseLang", "English");
  await form.fill("#courseHours", "1");
  await form.fill("#coursePrice", "1");
  await form.locator('[name="learnPoint"]').first().fill("Nothing");
  await form.locator("#chapters-title + button").click();
  await form.locator("section[aria-labelledby=chapters-title] > .sub input:not([type=file])").first().fill("One");
  await form.locator(".form-actions button").click();
  await form.locator("#told", { hasText: said }).waitFor();
  assert.equal(await at.db.collection("courses").countDocuments({ title: "A course that is late" }), 0);
  await form.goto(`${at.base}/admin/add-course`);
  await form.locator("main .notice", { hasText: said }).waitFor();
  assert.equal(await form.locator("#courseTitle").count(), 0);
  await form.goto(`${at.base}/manage/${COURSE}`);
  await form.locator("#vid", { hasText: said }).waitFor();
  assert.equal(await form.locator("#add-videos, #vid input[type=file], .docman input[type=file]").count(), 0);
  const ask = (path, body) => form.evaluate(async ([p, b]) => { const r = await fetch(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); return [r.status, await r.json()]; }, [path, body]);
  const chapterId = String((await at.db.collection("courses").findOne({ _id: COURSE })).chapters[0]._id);
  const late = await ask("/admin/videos/start", { courseId: String(COURSE), chapterId, title: "Late", batch: "late", place: 0, file: { name: "a.mp4", size: 1000, print: crypto.randomBytes(32).toString("hex") } });
  assert.deepEqual([late[0], late[1].code], [409, "uploadsOff"]);
  assert.equal((await ask("/admin/videos/upload-urls", { videoId: crypto.randomUUID(), files: ["master.m3u8"] }))[1].code, "uploadsOff");
  assert.equal((await ask("/admin/documents/uploads", { courseId: String(COURSE), filename: "a.pdf", size: 10 }))[0], 403);

  // The course they are for stays, with the right password too.
  await boss.goto(`${at.base}/manage/${COURSE}`);
  await boss.fill("#danger [name=password]", PASSWORD);
  await boss.locator("#danger button.btn-danger").click();
  await boss.locator("dialog[open] button.btn-danger").click();
  await boss.locator("#danger #told", { hasText: "يجري الآن رفع محاضرات" }).waitFor();
  assert.ok(await at.db.collection("courses").findOne({ _id: COURSE }));

  hold = false;
  await step(page, "Begun", "done");
  await step(page, "Chosen", "done");
  assert.ok((await lecture("Begun")) && (await lecture("Chosen")));
  await allow(true);
  await form.goto(`${at.base}/manage/${COURSE}`);
  await form.locator("#add-videos").waitFor();
  await Promise.all([boss.context().close(), page.context().close()]);
});

test("the server trusts nothing the browser says", async () => {
  const page = await enter();
  const other = await enter("super");
  const ask = (from, what, body) => from.evaluate(async ([w, b]) => { const r = await fetch(`/admin/videos/${w}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); return [r.status, await r.json()]; }, [what, body]);
  const chapterId = String((await at.db.collection("courses").findOne({ _id: COURSE })).chapters[0]._id);
  const print = crypto.randomBytes(32).toString("hex");
  const begin = { courseId: String(COURSE), chapterId, title: "By hand", batch: "b", place: 0, file: { name: "a.mp4", size: 1000, print } };
  const [status, { videoId, key }] = await ask(page, "start", begin);
  assert.equal(status, 200);
  assert.match(key, /^[0-9a-f]{32}$/);
  assert.equal((await ask(page, "start", begin))[1].videoId, videoId, "asked twice, begun once");
  assert.equal((await ask(page, "start", { ...begin, file: { ...begin.file, size: 21 * 1024 ** 3 } }))[1].code, "tooBig");
  assert.equal((await ask(page, "start", { ...begin, chapterId: "0".repeat(24) }))[1].code, "chapterMissing");
  const plan = { videoId, durations: [6000, 4000], qualities: [{ label: "480p", width: 854, height: 480 }] };
  assert.equal((await ask(page, "plan", { ...plan, qualities: [{ label: "../x", width: 2, height: 2 }] }))[0], 400);
  assert.equal((await ask(page, "plan", { ...plan, qualities: [{ label: "480p", width: 8000, height: 4500 }] }))[1].code, "tooTall");
  assert.equal((await ask(page, "plan", plan))[0], 200);
  assert.deepEqual((await ask(page, "plan", { ...plan, durations: [1] }))[1].plan.durations, plan.durations, "a plan never changes");
  for (const from of [other]) for (const [what, body] of [["resume", { videoId }], ["urls", { videoId, pieces: [{ q: "480p", n: 0, size: 160 }] }], ["finish", { videoId }]]) assert.equal((await ask(from, what, body))[0], 404, `${what} of somebody else`);
  for (const piece of [{ q: "480p", n: 2, size: 160 }, { q: "original", n: 0, size: 160 }, { q: "480p", n: 0, size: 161 }, { q: "480p", n: -1, size: 160 }, { q: "480p", n: 0, size: 2 ** 40 }]) assert.equal((await ask(page, "urls", { videoId, pieces: [piece] }))[0], 400);
  const [, { urls }] = await ask(page, "urls", { videoId, pieces: [{ q: "480p", n: 0, size: 160 }] });
  assert.match(new URL(urls[0]).searchParams.get("X-Amz-SignedHeaders"), /content-length/, "an address allows one exact size");
  assert.equal((await ask(page, "finish", { videoId }))[1].code, "incomplete");
  assert.equal((await ask(page, "detour", { videoId, q: "480p", n: 0, size: 160 }))[0], 404);
  const mine = (await uploads().distinct("_id"));
  const old = (await at.db.collection("courses").distinct("chapters.videos.videoId")).find((id) => !mine.includes(id) && [...at.world.s3.objects.keys()].some((key) => key.includes(`${id}/`)));
  const [stored] = [...at.world.s3.objects.keys()].filter((key) => key.includes(`${old}/`)).map((key) => key.split(`${old}/`)[1]);
  const given = (await ask(page, "upload-urls", { videoId: old, files: [stored, "480p/new.ts"] }))[1].urls;
  assert.equal(given[stored], "", "a stored lecture cannot be written over");
  assert.match(given["480p/new.ts"], /^http/, "what is missing may be added");
  assert.equal((await ask(page, "upload-urls", { videoId, files: ["480p/seg_00000.ts"] }))[1].code, "taken");
  await ask(page, "drop", { videoId });
  assert.equal((await ask(page, "urls", { videoId, pieces: [{ q: "480p", n: 0, size: 160 }] }))[0], 404);
  const student = await enter("student");
  for (const what of ["open", "start", "resume", "plan", "urls", "finish", "drop"]) assert.equal((await ask(student, what, { videoId }))[0], 403, what);
  await Promise.all([page, other, student].map((p) => p.context().close()));
});

test("uploads given up for two weeks are cleared away, and never what a lecture uses", async () => {
  const count = (id) => [...at.world.s3.objects.keys()].filter((key) => key.includes(id)).length;
  assert.ok(await eventually(async () => count(at.left) === 0, 60_000), `${count(at.left)} pieces are still there`);
  assert.ok(at.usedPieces > 0);
  assert.equal(count(at.used), at.usedPieces);
});

test("nothing went wrong unseen", () => assert.deepEqual(problems, []));
