/**
 * Who may play a video, and how the player gets it. The files stay in R2, encrypted; what makes them a video is the key,
 * and that leaves only here, for one player at a time.
 */
import { webcrypto } from "node:crypto";
import { piecesOf, playlist, rewrite } from "../http/playlists";
import { StorageError, readUrls } from "../http/storage";
import { type Ctx, type Me, identify } from "./session";
import { c } from "./db";
import { env } from "./env";
import { log } from "./log";

const VIDEO_ID = /^[0-9a-f-]{36}$/i;
export interface Playable { qualities: string[]; user: string }
interface Known { course: string; qualities: string[]; keyHex: string }
const known = new Map<string, { until: number; value: Known | null }>();

const allowed = async (ctx: Ctx, videoId: string): Promise<{ status: 200; me: Me; video: Known } | { status: 401 | 403 }> => {
  const me = await identify(ctx);
  if (!me) return { status: 401 };
  if (!VIDEO_ID.test(videoId)) return { status: 403 };
  let entry = known.get(videoId);
  if (!entry || entry.until < Date.now()) {
    const course = await (await c("courses")).findOne({ "chapters.videos.videoId": videoId }, { projection: { chapters: { $elemMatch: { "videos.videoId": videoId } } } });
    const video = course?.chapters?.[0]?.videos.find((v) => v.videoId === videoId);
    if (known.size > 2000) known.clear();
    entry = { until: Date.now() + 30_000, value: course && video ? { course: String(course._id), qualities: video.qualities.map((q) => q.label), keyHex: video.keyHex } : null };
    known.set(videoId, entry);
  }
  // The course list is read with the session on every call, so a removed course stops at once.
  if (!entry.value || !me.courses.includes(entry.value.course)) return { status: 403 };
  return { status: 200, me, video: entry.value };
};
export const playable = async (ctx: Ctx, videoId: string): Promise<{ status: 200; video: Playable } | { status: 401 | 403 }> => {
  const answer = await allowed(ctx, videoId);
  return answer.status === 200 ? { status: 200, video: { qualities: answer.video.qualities, user: answer.me.id } } : answer;
};

/**
 * A list whose pieces the player reads straight from R2, each by an address signed for a few hours. That spares the app a
 * request for every six seconds of video. The pieces are encrypted and the addresses open nothing else, so the finished
 * list is the same for everybody and kept for a while; whoever asks is checked every time.
 */
const DIRECT_SECONDS = 6 * 3600;
const PLAIN_NAME = /^[A-Za-z0-9_.-]+\.ts$/;
const signed = new Map<string, { text: string; until: number }>();
export const videoList = async (ctx: Ctx, videoId: string, quality: string): Promise<{ status: 200; text: string } | { status: 401 | 403 | 404 | 502 | 504 }> => {
  const answer = await allowed(ctx, videoId);
  if (answer.status !== 200) return answer;
  if (!answer.video.qualities.includes(quality)) return { status: 404 };
  const folder = `hls/${videoId}/${quality}/`;
  const kept = signed.get(folder);
  if (kept && kept.until > Date.now()) return { status: 200, text: kept.text };
  try {
    const list = await playlist(`${folder}playlist.m3u8`);
    const names = piecesOf(list);
    // Anything but the plain names our own encoder writes goes the careful way, through the app.
    const urls = names.every((name) => PLAIN_NAME.test(name)) ? new Map(readUrls(names.map((name) => folder + name), DIRECT_SECONDS).map((url, i) => [names[i]!, url])) : new Map<string, string>();
    const here = `/stream/${videoId}/${quality}/`;
    const text = rewrite(list, here, videoId, (name) => urls.get(name) ?? here + name);
    if (signed.size > 100) signed.clear();
    signed.set(folder, { text, until: Date.now() + 30 * 60_000 });
    return { status: 200, text };
  } catch (error) {
    if (error instanceof StorageError) return { status: error.status };
    throw error;
  }
};

/** Which lectures each student took the key of lately. In memory: a restart forgives, and a copying program is noticed again within minutes. */
const HOUR = 3_600_000;
const taken = new Map<string, Map<string, number>>();
const tooMany = (me: Me, videoId: string) => {
  if (me.admin || !env().rateLimits) return false;
  if (taken.size > 5000) taken.clear();
  const mine = taken.get(me.id) ?? new Map<string, number>();
  taken.set(me.id, mine);
  const now = Date.now();
  for (const [id, at] of mine) if (now - at > 24 * HOUR) mine.delete(id);
  if (!mine.has(videoId)) { // the same lecture again is always fine
    const { perHour, perDay } = env().video;
    if (mine.size >= perDay || [...mine.values()].filter((at) => now - at < HOUR).length >= perHour) { log.warn("video.too_many", { user: me.id, day: mine.size }); return true; }
  }
  mine.set(videoId, now);
  return false;
};

/**
 * The key, locked for the one player that asks: it sends the public half of a key pair made a moment ago, and only its
 * private half, which never leaves that page, opens the answer. Programs that download a video by its address get nothing
 * they can use. Answer: our public key (65 bytes), a nonce (12), the locked key with its check (32).
 */
const curve = { name: "ECDH", namedCurve: "P-256" };
export const lockFor = async (publicKey: string, videoId: string, key: Buffer) => {
  const { subtle } = webcrypto;
  const theirs = await subtle.importKey("raw", Buffer.from(publicKey, "base64url"), curve, false, []);
  const ours = (await subtle.generateKey(curve, false, ["deriveBits"])) as webcrypto.CryptoKeyPair;
  const shared = await subtle.importKey("raw", await subtle.deriveBits({ name: "ECDH", public: theirs }, ours.privateKey, 256), "HKDF", false, ["deriveKey"]);
  const lock = await subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: Buffer.from(`ohs-video-key ${videoId}`) }, shared, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  return Buffer.concat([Buffer.from(await subtle.exportKey("raw", ours.publicKey)), iv, Buffer.from(await subtle.encrypt({ name: "AES-GCM", iv }, lock, key))]);
};
/** iPhones before iOS 17.1 play video themselves, where no page can open a locked key: only they get it plain. */
const PLAYS_ITSELF = /\b(iPhone|iPod|iPad)\b/;
export const PUBLIC_KEY = /^B[A-Za-z0-9_-]{86}$/;
export const videoKey = async (ctx: Ctx, videoId: string, publicKey: string | null): Promise<{ status: 200; key: string } | { status: 400 | 401 | 403 | 429 }> => {
  const answer = await allowed(ctx, videoId);
  if (answer.status !== 200) return answer;
  if (publicKey === null && !PLAYS_ITSELF.test(ctx.ua)) { log.info("video.key_refused", { user: answer.me.id }); return { status: 403 }; }
  if (tooMany(answer.me, videoId)) return { status: 429 };
  const key = Buffer.from(answer.video.keyHex, "hex");
  if (publicKey === null) return { status: 200, key: key.toString("base64") };
  if (!PUBLIC_KEY.test(publicKey)) return { status: 400 };
  try { return { status: 200, key: (await lockFor(publicKey, videoId, key)).toString("base64") }; } catch { return { status: 400 }; } // not a point on the curve
};
