const test = require("node:test");
const assert = require("node:assert/strict");

process.env.R2_BUCKET = process.env.R2_BUCKET || "test";
process.env.R2_ACCOUNT_ID = process.env.R2_ACCOUNT_ID || "acct";
process.env.R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID || "k";
process.env.R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY || "s";

const { rewritePlaylist } = require("../src/controllers/stream.controllers.js");

const VID = "22222222-2222-4222-8222-222222222222";
const PREFIX = `/stream/${VID}/480p/`;

const playlist = (keyUri) =>
  [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    "#EXT-X-TARGETDURATION:10",
    `#EXT-X-KEY:METHOD=AES-128,URI="${keyUri}",IV=0x00000000000000000000000000000001`,
    "#EXTINF:10.0,",
    "seg_000.ts",
    "#EXT-X-ENDLIST",
    "",
  ].join("\n");

test("rewritePlaylist: key URI baked with another host becomes same-origin", () => {
  for (const baked of [
    `https://old-domain.example/stream/${VID}/key`,
    `http://www.example.com/stream/${VID}/key`,
    `https://example.com/stream/${VID}/key`,
  ]) {
    const out = rewritePlaylist(Buffer.from(playlist(baked)), PREFIX, VID);
    assert.match(out, new RegExp(`URI="/stream/${VID}/key"`));
    assert.doesNotMatch(out, /https?:\/\//);
  }
});

test("rewritePlaylist: segments are prefixed, IV and other tags kept, CRLF tolerated", () => {
  const out = rewritePlaylist(
    Buffer.from(playlist(`https://x.example/stream/${VID}/key`).replace(/\n/g, "\r\n")),
    PREFIX,
    VID,
  );
  assert.match(out, new RegExp(`^${PREFIX}seg_000\\.ts$`, "m"));
  assert.match(out, /IV=0x0{31}1/);
  assert.match(out, /#EXT-X-ENDLIST/);
});

test("rewritePlaylist: a key URI for a different video is never honoured", () => {
  const out = rewritePlaylist(
    Buffer.from(playlist("https://x.example/stream/99999999-9999-4999-8999-999999999999/key")),
    PREFIX,
    VID,
  );
  assert.match(out, new RegExp(`URI="/stream/${VID}/key"`));
});

// ---- playlist cache: never make a viewer wait on a slow/unreachable R2 -------
const delivery = require("../src/utils/videoDelivery.js");

test("playlist cache: expired copy is served instantly while R2 is down (stale-while-revalidate)", async () => {
  let calls = 0;
  let down = false;
  delivery.__setObjectFetcher(async () => {
    calls++;
    if (down) {
      const e = new Error("connect timeout");
      e.name = "TimeoutError";
      throw e;
    }
    return Buffer.from("#EXTM3U\n");
  });
  delivery.__setPlaylistTtl(10);
  const key = "hls/swr/master.m3u8";
  await delivery.getPlaylistBuffer(key); // warm
  await new Promise((r) => setTimeout(r, 30)); // expire
  down = true;
  const started = Date.now();
  const buf = await delivery.getPlaylistBuffer(key);
  assert.equal(buf.toString(), "#EXTM3U\n");
  assert.ok(Date.now() - started < 50, "must not wait for R2");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls, 2, "one background refresh attempt, deduplicated");
});

test("playlist cache: concurrent cold misses share one R2 request", async () => {
  let calls = 0;
  delivery.__setObjectFetcher(async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 20));
    return Buffer.from("x");
  });
  delivery.__setPlaylistTtl(60000);
  await Promise.all([1, 2, 3, 4, 5].map(() => delivery.getPlaylistBuffer("hls/cold/a.m3u8")));
  assert.equal(calls, 1);
});

test("playlist cache: cold miss with R2 down fails with a transient error (-> 502/504, not 404)", async () => {
  delivery.__setObjectFetcher(async () => {
    const e = new Error("t");
    e.name = "TimeoutError";
    throw e;
  });
  await assert.rejects(() => delivery.getPlaylistBuffer("hls/never/a.m3u8"), (e) => delivery.isTransientError(e));
});

// ---- optional CDN for segments (R2_PUBLIC_BASE_URL) --------------------------
test("rewritePlaylist: with a CDN base, .ts lines go to the CDN and the key stays on the app", () => {
  const cdn = `https://video.example.com/hls/${VID}/480p/`;
  const out = rewritePlaylist(Buffer.from(playlist(`https://x.example/stream/${VID}/key`)), PREFIX, VID, cdn);
  assert.match(out, new RegExp(`^${cdn.replace(/[.*+?^${}()|[\]\\/]/g, "\$&")}seg_000\.ts$`, "m"));
  assert.match(out, new RegExp(`URI="/stream/${VID}/key"`), "key never leaves the authenticated app");
});

test("rewritePlaylist: a CDN base never touches non-segment (playlist) lines", () => {
  const master = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n480p/playlist.m3u8\n";
  const out = rewritePlaylist(Buffer.from(master), `/stream/${VID}/`, VID, "https://video.example.com/hls/x/");
  assert.match(out, new RegExp(`^/stream/${VID}/480p/playlist\.m3u8$`, "m"));
});

test("config: R2_PUBLIC_BASE_URL must be https and is normalised; bad values are ignored", () => {
  const { loadConfig } = require("../src/config");
  const base = { NODE_ENV: "test", MONGO_URI: "m", PRIVATE_KEY: "k".repeat(40), BASE_URL: "https://a.example", R2_ACCOUNT_ID: "a", R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s", R2_BUCKET: "b" };
  assert.equal(loadConfig({ ...base, R2_PUBLIC_BASE_URL: "https://video.example.com/" }).r2.publicBaseUrl, "https://video.example.com");
  assert.equal(loadConfig({ ...base, R2_PUBLIC_BASE_URL: "http://video.example.com" }).r2.publicBaseUrl, "");
  assert.equal(loadConfig({ ...base, R2_PUBLIC_BASE_URL: "not a url" }).r2.publicBaseUrl, "");
  assert.equal(loadConfig(base).r2.publicBaseUrl, "");
});
