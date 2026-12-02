const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { setup } = require("./helpers/harness.js");

const env = setup();
const app = env.createApp({ config: env.getConfig() });

const oid = (n) => String(n).padStart(24, "0");
const video = (n) => ({ _id: oid(n), title: `Video ${n}`, videoId: "44444444-4444-4444-8444-44444444444" + n, durationSeconds: 90, qualities: [{ label: "720p" }] });
const course = { _id: oid(1), title: "Anatomy <b>101</b>", description: "desc", price: 12, lang: "ar", hours: 3, students: 4, lecturesNumber: 2, thumbnail: "a".repeat(32) + ".webp", learnPoint: ["point"], chapters: [{ _id: oid(2), chapTitle: "Chapter", videos: [video(1), video(2)] }] };
const locals = {
  user: { data: "a@b.co", admin: true }, errors: null, error: null, note: null, csrfToken: "tok", back: "/",
  course, courses: [course], latest: course, currentVideo: course.chapters[0].videos[0], currentChapter: course.chapters[0],
  userOwns: false, userM: { userName: "n", email: "a@b.co", userId: 100001, courses: [], admin: false, verified: true, sessionLimitExempt: false },
  foundUser: { userName: "n", email: "a@b.co", userId: 100001, admin: false, verified: true, courses: [] },
  blocks: [{ _id: oid(3), type: "ip", value: "1.2.3.4", reason: "r", createdAt: new Date() }],
  ownedCourseIds: new Set(), activeSessions: [{ sessionId: "s1", ip: "1.1.1.1", deviceId: "d", lastSeenAt: new Date(), userAgent: "ua" }],
  token: "A".repeat(43), done: false, showResend: false, pageTitle: "t",
};

const viewsDir = path.join(env.src, "views");
const names = fs.readdirSync(viewsDir).filter((f) => f.endsWith(".ejs")).map((f) => f.replace(/\.ejs$/, ""));

for (const name of names) {
  test(`view renders: ${name}`, async () => {
    const html = await new Promise((res, rej) => app.render(name, { ...locals }, (e, h) => (e ? rej(e) : res(h))));
    assert.match(html, /<html/);
    const posts = (html.match(/<form[^>]*method="POST"/g) || []).length;
    assert.equal((html.match(/name="_csrf" value="tok"/g) || []).length, posts, "every POST form carries a CSRF token");
    assert.doesNotMatch(html, /<b>101<\/b>/, "titles are HTML-escaped");
  });
}

test("every view directory entry is covered", () => assert.ok(names.length >= 19, String(names.length)));

test("verify/reset views render each state", async () => {
  for (const [name, extra] of [["verify", { token: "A".repeat(43) }], ["verify", { token: null }], ["verify", { done: true, note: "ok", token: null }], ["resetPassword", { token: null, error: "bad" }], ["resetPassword", { done: true, note: "ok", token: null }]]) {
    const html = await new Promise((res, rej) => app.render(name, { ...locals, ...extra }, (e, h) => (e ? rej(e) : res(h))));
    assert.match(html, /<html/);
  }
});

test("watch page links the vendored player stylesheet inside <head>, with no CDN reference", async () => {
  const html = await new Promise((res, rej) => app.render("watch", { ...locals }, (e, h) => (e ? rej(e) : res(h))));
  const head = html.slice(html.indexOf("<head>"), html.indexOf("</head>"));
  assert.match(head, /\/js\/vendor\/videojs\/global\.css\?v=[0-9a-f]{10}/);
  assert.match(html, /<script type="module" src="\/js\/vendor\/videojs\/video\.js">/);
  assert.match(html, /<hlsjs-video src="\/stream\/[0-9a-f-]{36}\/master\.m3u8"/);
  assert.doesNotMatch(html, /jsdelivr|unpkg|cdnjs/);
});
