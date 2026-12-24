/**
 * Encrypted video. Playlists and the key are checked in full every time. Our player says that it can read the pieces
 * from R2 itself ("x-video: direct") and gets a list that leads there: the usual way, without a request to the app.
 * The way through the app stays for old iPhones and for networks that do not let R2 through. There, a piece is useless
 * without the key, so once a student was let in, a signed pass of one minute stands in for the check.
 */
import { ask } from "../ask";
import { env } from "../core/env";
import { log } from "../core/log";
import { safeEqual, sha256Hex, sign } from "../core/tokens";
import type { Ctx } from "../core/session";
import { PRIVATE, cookie, cookiesOf, empty, json } from "./context";
import { playlist, rewrite } from "./playlists";
import { StorageError, openObject } from "./storage";

const PASS = "vpass";
const PASS_SECONDS = 60;
/** While the database cannot answer, a pass that has just run out goes on counting: whoever is watching notices nothing. */
const GRACE_SECONDS = 15 * 60;
const body = (videoId: string, until: number, ctx: Ctx) => `${videoId}.${until}.${sha256Hex(`${ctx.token}|${ctx.ip}`)}`;
const givePass = (videoId: string, ctx: Ctx) => { const until = Date.now() + PASS_SECONDS * 1000; return cookie(PASS, `${videoId}.${until}.${sign("video-pass", body(videoId, until, ctx))}`, PASS_SECONDS + GRACE_SECONDS, "/stream", env().production); };
const holdsPass = (request: Request, videoId: string, ctx: Ctx, grace = 0) => {
  const [id, until, signature] = (cookiesOf(request.headers.get("cookie"))[PASS] ?? "").split(".");
  return id === videoId && Number(until) + grace * 1000 > Date.now() && !!signature && !!ctx.token && safeEqual(signature, sign("video-pass", body(videoId, Number(until), ctx)));
};

const ROUTE = /^\/stream\/([^/]+)\/(?:(master\.m3u8)|(key)|([A-Za-z0-9_-]+)\/(?:(playlist\.m3u8)|([A-Za-z0-9_.-]+\.ts)))$/;
export const stream = async (request: Request, path: string, ctx: Ctx): Promise<Response> => {
  const [, videoId, master, key, quality, list, segment] = ROUTE.exec(path) ?? [];
  if (!videoId) return empty(/^\/stream\/[^/]+\/[^/]+\/[^/]+$/.test(path) ? 400 : 404);
  const file = (name: string) => `hls/${videoId}/${name}`;
  try {
    if (segment && holdsPass(request, videoId, ctx)) return await media(request, file(`${quality}/${segment}`));

    const later = () => empty(503, { "retry-after": "2" });
    const refused = (status: number) => (status === 401 ? json({ error: "signed_out", reason: ctx.token ? "revoked" : "anonymous" }, 401) : empty(status, status === 429 || status > 500 ? { "retry-after": "60" } : {}));
    if (key) {
      const answer = await ask("videoKey", ctx, videoId, request.headers.get("x-video-key"));
      if (!("value" in answer)) return later();
      if (answer.value.status !== 200) return refused(answer.value.status);
      return new Response(new Uint8Array(Buffer.from(answer.value.key, "base64")), { headers: { ...PRIVATE, "set-cookie": givePass(videoId, ctx), "content-type": "application/octet-stream" } });
    }
    if (list && request.headers.get("x-video") === "direct" && env().video.direct && !env().r2.publicUrl) {
      const answer = await ask("videoList", ctx, videoId, quality!);
      if (!("value" in answer)) return later();
      if (answer.value.status !== 200) return refused(answer.value.status);
      return m3u8(answer.value.text, { "set-cookie": givePass(videoId, ctx) });
    }

    const answer = await ask("playable", ctx, videoId);
    if (!("value" in answer)) return segment && holdsPass(request, videoId, ctx, GRACE_SECONDS) ? await media(request, file(`${quality}/${segment}`)) : later();
    if (answer.value.status !== 200) return refused(answer.value.status);
    const { video } = answer.value;
    const pass = { "set-cookie": givePass(videoId, ctx) };
    if (master) return m3u8(rewrite(await playlist(file("master.m3u8")), `/stream/${videoId}/`, videoId), pass);
    if (!video.qualities.includes(quality!)) return empty(404);
    if (list) {
      const cdn = env().r2.publicUrl;
      return m3u8(rewrite(await playlist(file(`${quality}/playlist.m3u8`)), `/stream/${videoId}/${quality}/`, videoId, cdn ? (name) => `${cdn}/${file(`${quality}/${name}`)}` : undefined), pass);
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
