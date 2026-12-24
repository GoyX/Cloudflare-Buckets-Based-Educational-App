/**
 * New lectures made by the admin's own browser: encoding, sending, publishing, and everything that can go wrong on the way.
 * Used by encoder.js and encoder-failures.js.
 */
const { before, after } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
const mongoose = require("mongoose");
const { chromium } = require("playwright");
const { startWorld } = require("./world.js");
const { USERS, PASSWORD, idOf } = require("./seed.js");

const COURSE = idOf("course-accounting");
const at = {};
let world, base, db, browser, dir;
const problems = [];
const films = {};
/** A made-up video. The number of seconds, how it is stored, and what else is special about it. */
const film = (name, seconds, { size = "1280x720", rate = 25, video = ["-c:v", "libx264", "-preset", "ultrafast", "-g", "50", "-pix_fmt", "yuv420p"], audio = ["-c:a", "aac", "-b:a", "96k"], filter, ext = "mp4", input = [] } = {}) => {
  const file = path.join(dir, `${name}.${ext}`);
  execFileSync("ffmpeg", ["-v", "error", "-y", ...input, "-f", "lavfi", "-i", `testsrc2=size=${size}:rate=${rate}:duration=${seconds}`, "-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`, ...(filter ? ["-vf", filter] : []), ...video, ...audio, file]);
  return (films[name] = file);
};
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ohs-encoder-"));
  world = await startWorld();
  // Two uploads given up long ago, for housekeeping: one left pieces, the other's id is that of a lecture and must stay.
  const early = await mongoose.createConnection(world.mongoUri).asPromise();
  const used = (await early.db.collection("courses").findOne({ _id: COURSE })).chapters[0].videos[0].videoId;
  const old = new Date(Date.now() - 20 * 86_400_000), left = "0a0a0a0a-0000-4000-8000-00000000000a";
  await early.db.collection("videouploads").insertMany([[left, "open"], [used, "dropped"]].map(([_id, state]) => ({ _id, state, owner: idOf("user-admin"), keyHex: "0".repeat(32), courseId: COURSE, chapterId: COURSE, title: "Given up", batch: "old", place: 0, file: { name: "old.mp4", size: 1, print: "0".repeat(64) }, at: old, touchedAt: old })));
  for (let n = 0; n < 45; n++) world.s3.put(`files/hls/${left}/480p/seg_${n}.ts`, Buffer.alloc(16));
  await early.close();
  Object.assign(at, { left, used, usedPieces: [...world.s3.objects.keys()].filter((key) => key.includes(used)).length });
  // The whole browser, as admins have it: the small one that Playwright starts otherwise ends itself when a page takes a remembered file out of IndexedDB.
  [base, browser] = await Promise.all([world.start(process.env.E2E_APP || "next"), chromium.launch({ channel: "chromium", args: ["--autoplay-policy=no-user-gesture-required"] })]);
  db = (await mongoose.createConnection(world.mongoUri).asPromise()).db;
  Object.assign(at, { world, base, db, dir });
}, { timeout: 90_000 });
after(async () => { await browser?.close(); await db?.client.close(); world?.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

const signIn = async (page, who) => {
  await page.goto(`${base}/login`);
  await page.fill('[name="email"]', USERS[who].email);
  await page.fill('[name="password"]', PASSWORD);
  await page.locator('main form button[type="submit"]').first().click();
  await page.waitForURL(`${base}/`);
};
/** `remembers`: the browser's own window for files, which cannot be used from a test, is replaced by one that hands out a stored file. */
const enter = async (who = "admin", prepare) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "en" });
  context.setDefaultTimeout(20_000);
  await context.addInitScript(() => { delete window.showOpenFilePicker; });
  await prepare?.(context);
  const page = await tab(context);
  await signIn(page, who);
  return page;
};
const tab = async (context) => {
  const page = await context.newPage();
  page.on("pageerror", (error) => problems.push(`${page.url()}: ${error.message}`));
  page.on("console", (message) => { if (/Content Security Policy/i.test(message.text())) problems.push(message.text().slice(0, 300)); if (process.env.SHOW) console.log(message.text()); });
  return page;
};
const choose = async (page, ...files) => { const [window] = await Promise.all([page.waitForEvent("filechooser"), page.locator("#add-videos button[type=button].btn-quiet:not(.btn-icon)").click()]); await window.setFiles(files); };
const send = async (page, ...files) => { await page.goto(`${base}/manage/${COURSE}`); await choose(page, ...files); await page.locator("#add-videos button[type=submit]").click(); };
const row = (page, title) => page.locator(".videos-panel .dl", { hasText: title });
const step = (page, title, ...steps) => page.locator(steps.map((s) => `.videos-panel .dl[data-step="${s}"]`).join(","), { hasText: title }).waitFor({ timeout: 50_000 });
const lectures = async () => (await db.collection("courses").findOne({ _id: COURSE })).chapters.flatMap((ch) => ch.videos);
const lecture = async (title) => (await lectures()).find((v) => v.title === title);
const uploads = () => db.collection("videouploads");
const pieces = (videoId, label = "") => [...world.s3.objects].filter(([key]) => key.includes(`${videoId}/${label}`) && key.endsWith(".ts"));
const eventually = async (check, ms = 15_000) => { for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 80))) { const value = await check(); if (value || Date.now() > end) return value; } };

/** What ffmpeg, which knows nothing of this app, finds in a stored version after unlocking it. */
const inspect = (video, label) => {
  const to = fs.mkdtempSync(path.join(dir, "check-"));
  const text = (name) => { const [, object] = [...world.s3.objects].find(([key]) => key.endsWith(`${video.videoId}/${name}`)); return object.body; };
  const list = text(`${label}/playlist.m3u8`).toString();
  fs.writeFileSync(path.join(to, "key"), Buffer.from(video.keyHex, "hex"));
  fs.writeFileSync(path.join(to, "list.m3u8"), list.replace(/URI="[^"]*"/g, 'URI="key"'));
  for (const name of list.match(/seg_\d+\.ts/g)) fs.writeFileSync(path.join(to, name), text(`${label}/${name}`));
  const read = (...more) => { const { stdout, stderr } = spawnSync("ffprobe", ["-v", "warning", "-allowed_extensions", "ALL", ...more, "-of", "json", path.join(to, "list.m3u8")], { cwd: to, encoding: "utf8", maxBuffer: 1e8 }); return { ...JSON.parse(stdout), said: stderr }; };
  const { streams, said } = read("-show_streams", "-count_frames");
  const picture = streams.find((s) => s.codec_type === "video"), sound = streams.find((s) => s.codec_type === "audio");
  const times = read("-select_streams", "v", "-show_entries", "packet=pts_time").packets.map((p) => Number(p.pts_time)).sort((a, b) => a - b);
  return { list, said, picture, sound, frames: Number(picture.nb_read_frames), times, seconds: times.at(-1) - times[0], durations: [...list.matchAll(/EXTINF:([\d.]+)/g)].map((m) => Number(m[1])), folder: to };
};

/** How alike a stored version and its file are, 1 being the same. */
const likeness = (seen, file) => { const { width, height } = seen.picture; const { stderr } = spawnSync("ffmpeg", ["-allowed_extensions", "ALL", "-i", "list.m3u8", "-i", file, "-lavfi", `[0:v]scale=in_range=auto:out_range=tv,format=yuv420p,settb=1/25,setpts=N[a];[1:v]scale=${width}:${height}:out_range=tv,format=yuv420p,settb=1/25,setpts=N[b];[a][b]ssim`, "-f", "null", "-"], { cwd: seen.folder, encoding: "utf8" }); return Number(/All:([\d.]+)/.exec(stderr)?.[1]); };

module.exports = { at, problems, films, film, COURSE, enter, signIn, tab, choose, send, row, step, lectures, lecture, uploads, pieces, eventually, inspect, likeness };
