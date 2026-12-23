// A viewer who leaves (next lecture, closed tab, lost signal) while R2 is still answering must not
// leave the R2 response open. On Node 24+ pipeline() refuses a closed response by THROWING, so the
// response was forgotten: it held its socket and buffers, and when the connection pool was later
// closed every forgotten one failed at once with an unhandled "aborted", which stopped the server.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { PassThrough, Writable } = require("stream");
const path = require("path");
const { setup } = require("./helpers/harness.js");

const env = setup({ THUMBNAIL_STORAGE: "r2" });
const S = (p) => require(path.join(env.src, p));
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

/** Requests `route`, closes the viewer's connection while R2 is "thinking", then lets R2 answer. */
const leaveBeforeAnswer = async (route, prepare = () => {}) => {
  const http = require("http");
  const source = new PassThrough();
  let asked;
  let answer;
  const wasAsked = new Promise((resolve) => (asked = resolve));
  S("utils/videoDelivery.js").__setSend(() => {
    asked();
    return new Promise((resolve) => (answer = () => resolve({ Body: source, ContentLength: 1000 })));
  });
  await prepare();
  const server = await new Promise((resolve) => { const s = env.app.listen(0, "127.0.0.1", () => resolve(s)); });
  try {
    const closed = new Promise((resolve) => server.on("connection", (socket) => socket.on("close", resolve)));
    const req = http.get({ port: server.address().port, path: route, agent: false });
    req.on("error", () => {});
    await wasAsked;
    req.destroy();
    await closed;
    await tick();
    answer();
    await tick();
    return source;
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
};

test("a cover requested by a viewer who already left: the R2 response is closed", async () => {
  const source = await leaveBeforeAnswer(`/uploads/${"a".repeat(32)}.webp`);
  assert.equal(source.destroyed, true, "the R2 response must not be left open");
});

test("streamToViewer: a viewer who already left closes the source, and a late failure is not fatal", async () => {
  const { streamToViewer } = S("utils/streamToViewer.js");
  const source = new PassThrough();
  const viewer = new Writable({ write: (chunk, encoding, done) => done() });
  viewer.destroy();
  await tick();
  let reported = 0;
  streamToViewer(source, viewer, () => (reported += 1));
  assert.equal(source.destroyed, true);
  // What the R2 client does when its connection pool is closed. Without a listener this would be an
  // uncaught exception, and node:test fails the file for it.
  source.emit("error", Object.assign(new Error("aborted"), { code: "ECONNRESET" }));
  await tick();
  assert.equal(reported, 0, "a viewer leaving is not an error");
});

test("streamToViewer: delivers everything, reports a broken source once, ignores a viewer leaving midway", async () => {
  const { streamToViewer } = S("utils/streamToViewer.js");
  const run = async (act) => {
    const source = new PassThrough();
    const got = [];
    const errors = [];
    const viewer = new Writable({ write: (chunk, encoding, done) => { got.push(chunk); done(); } });
    streamToViewer(source, viewer, (error) => errors.push(error.message));
    await act(source, viewer);
    await tick();
    return { text: Buffer.concat(got).toString(), errors, source };
  };
  const whole = await run((source) => { source.write("one "); source.end("two"); });
  assert.deepEqual([whole.text, whole.errors], ["one two", []]);
  const broken = await run((source) => source.destroy(new Error("aborted")));
  assert.deepEqual(broken.errors, ["aborted"]);
  const left = await run((source, viewer) => { source.write("x"); viewer.destroy(); });
  assert.deepEqual(left.errors, []);
  assert.equal(left.source.destroyed, true);
});

test("the video, cover and document handlers all send files through streamToViewer", () => {
  // The rule that prevents the leak only holds if nobody pipes an R2 response directly.
  const fs = require("fs");
  for (const file of ["stream", "thumbnail", "documentDownload"]) {
    const code = fs.readFileSync(path.join(env.src, `controllers/${file}.controllers.js`), "utf8");
    assert.match(code, /streamToViewer/, file);
    assert.doesNotMatch(code, /\bpipeline\(/, file);
  }
});
