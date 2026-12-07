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
