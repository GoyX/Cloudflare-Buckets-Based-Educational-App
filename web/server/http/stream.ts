/**
 * Encrypted video. Playlists and the key are checked in full every time. A segment is useless without the key,
 * so once a student was let in, a signed pass of one minute stands in for the check, and a lecture costs about
 * one database question a minute instead of one for every six seconds of video.
 */
import { ask } from "../ask";
import { env } from "../core/env";
import { log } from "../core/log";
import { safeEqual, sha256Hex, sign } from "../core/tokens";
import type { Ctx } from "../core/session";
import { PRIVATE, cookie, cookiesOf, empty, json } from "./context";
import { StorageError, openObject } from "./storage";

const PASS = "vpass";
const PASS_SECONDS = 60;
const body = (videoId: string, until: number, ctx: Ctx) => `${videoId}.${until}.${sha256Hex(`${ctx.token}|${ctx.ip}`)}`;
const givePass = (videoId: string, ctx: Ctx) => { const until = Date.now() + PASS_SECONDS * 1000; return cookie(PASS, `${videoId}.${until}.${sign("video-pass", body(videoId, until, ctx))}`, PASS_SECONDS, "/stream", env().production); };
const holdsPass = (request: Request, videoId: string, ctx: Ctx) => {
  const [id, until, signature] = (cookiesOf(request.headers.get("cookie"))[PASS] ?? "").split(".");
  return id === videoId && Number(until) > Date.now() && !!signature && !!ctx.token && safeEqual(signature, sign("video-pass", body(videoId, Number(until), ctx)));
};

/** Playlists are small and never change, so each server keeps the ones in use. */
const playlists = new Map<string, { text: string; until: number }>();
const playlist = async (key: string) => {
  const known = playlists.get(key);
  if (known && known.until > Date.now()) return known.text;
  try {
    const text = await (await openObject(key)).text();
    if (playlists.size > 300) playlists.clear();
    playlists.set(key, { text, until: Date.now() + 30 * 60_000 });
    return text;
  } catch (error) {
    if (known && !(error instanceof StorageError && error.status === 404)) return known.text;
    throw error;
  }
};
/**
 * The key's address was written when the video was made and may name another host, which would lose the
 * cookie. It is always this site's key for this video; any other address in a playlist is never followed.
 */
export const rewrite = (text: string, prefix: string, videoId: string, segments = prefix) =>
  text.split("\n").map((line) => {
    const bare = line.trim();
    if (!bare) return line;
    if (bare.startsWith("#")) return /^#EXT-X-(SESSION-)?KEY:/.test(bare) ? line.replace(/URI="[^"]*"/, `URI="/stream/${videoId}/key"`) : line;
    return `${/\.ts(\?.*)?$/.test(bare) ? segments : prefix}${bare}`;
  }).join("\n");

const ROUTE = /^\/stream\/([^/]+)\/(?:(master\.m3u8)|(key)|([A-Za-z0-9_-]+)\/(?:(playlist\.m3u8)|([A-Za-z0-9_.-]+\.ts)))$/;
export const stream = async (request: Request, path: string, ctx: Ctx): Promise<Response> => {
  const [, videoId, master, key, quality, list, segment] = ROUTE.exec(path) ?? [];
  if (!videoId) return empty(/^\/stream\/[^/]+\/[^/]+\/[^/]+$/.test(path) ? 400 : 404);
  const file = (name: string) => `hls/${videoId}/${name}`;
  try {
    if (segment && holdsPass(request, videoId, ctx)) return await media(request, file(`${quality}/${segment}`));

    const answer = await ask("playable", ctx, videoId);
    if (!("value" in answer)) return empty(503, { "retry-after": "2" });
    if (answer.value.status === 401) return json({ error: "signed_out", reason: ctx.token ? "revoked" : "anonymous" }, 401);
    if (answer.value.status !== 200) return empty(403);
    const { video } = answer.value;
    const pass = { "set-cookie": givePass(videoId, ctx) };
    if (key) return new Response(new Uint8Array(Buffer.from(video.keyHex, "hex")), { headers: { ...PRIVATE, ...pass, "content-type": "application/octet-stream" } });
    if (master) return m3u8(rewrite(await playlist(file("master.m3u8")), `/stream/${videoId}/`, videoId), pass);
    if (!video.qualities.includes(quality!)) return empty(404);
    if (list) {
      const cdn = env().r2.publicUrl;
      return m3u8(rewrite(await playlist(file(`${quality}/playlist.m3u8`)), `/stream/${videoId}/${quality}/`, videoId, cdn ? `${cdn}/${file(`${quality}/`)}` : undefined), pass);
    }
    return await media(request, file(`${quality}/${segment}`), pass);
  } catch (error) {
    if (request.signal.aborted) return new Response(null, { status: 499 });
    const status = error instanceof StorageError ? error.status : 500;
    log.warn("stream.failed", { status, err: error });
    return empty(status, status > 500 ? { "retry-after": "2" } : {});
  }
};
const m3u8 = (text: string, headers: Record<string, string>) => new Response(text, { headers: { ...PRIVATE, ...headers, "content-type": "application/vnd.apple.mpegurl" } });
const media = async (request: Request, key: string, headers: Record<string, string> = {}) => {
  const object = await openObject(key, { signal: request.signal });
  const length = object.headers.get("content-length");
  return new Response(object.body, { headers: { ...PRIVATE, ...headers, "content-type": "video/mp2t", ...(length ? { "content-length": length } : {}) } });
};
