/**
 * New lectures, encoded by the admin's own browser (encoder/). The server decides everything that matters: the id, the key,
 * which pieces belong to the video, and whether all of them arrived. Only then does it write the lists and show the lecture.
 *
 * An upload is one record in `videouploads` and pieces under `hls/<its id>/`. What is already there is read from the storage
 * itself, so an upload can go on after a closed tab, a crash or on another computer. No stored lecture is ever touched.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { DETOUR_BYTES, GB, type Plan, type VideoRules, ivText, pieceName, tooTall } from "@/encoder/rules";
import { listObjects, send, uploadUrl } from "../../http/storage";
import { type Lecture, ObjectId, c, isDuplicate, isId, oid, same } from "../db";
import { env } from "../env";
import { soon } from "../later";
import { log } from "../log";
import { type Ctx, type Me, mustAdmin } from "../session";
import { settings, videoRules } from "../site";
import { cleanTitle, showLecture } from "./courses";

export interface VideoUpload { _id: string; owner: ObjectId; state: "open" | "done" | "dropped"; keyHex?: string; courseId: ObjectId; chapterId: ObjectId; title: string; batch: string; place: number; file: { name: string; size: number; print: string }; rules: VideoRules; plan?: Plan; at: Date; touchedAt: Date }
export type VideoFault = "badRequest" | "missing" | "tooBig" | "tooTall" | "tooMany" | "titleBad" | "chapterMissing" | "incomplete" | "uploadsOff";
export interface Reply { status: number; body: Record<string, unknown> }
class Fault extends Error { constructor(public status: number, public code: VideoFault, public more: Record<string, unknown> = {}) { super(code); } }
const bad = () => new Fault(400, "badRequest");

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const LABEL = /^(original|\d{3,4}p)$/;
const HOUR = 3_600_000;
/** Long enough to begin sending, short enough that no address outlives its lecture for long. New ones cost one question. */
const URL_SECONDS = 15 * 60;
const MAX_OPEN = 300;
const MAX_PIECE = 512 * 1024 ** 2;
const ABANDONED_DAYS = 14;
/** A dropped upload is left alone for a moment: its last answer may still be on the way. */
const REST_MS = 120_000;
const uploads = async () => (await c("videouploads")) as unknown as import("mongodb").Collection<VideoUpload>;
const whole = (value: unknown, min: number, max: number): value is number => Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
const folder = (id: string) => `hls/${id}/`;

const mine = async (me: Me, id: unknown) => {
  if (typeof id !== "string" || !UUID.test(id)) throw bad();
  const found = await (await uploads()).findOne({ _id: id, owner: oid(me.id) });
  if (!found) throw new Fault(404, "missing");
  return found;
};
const open = async (me: Me, id: unknown) => { const found = await mine(me, id); if (found.state !== "open") throw new Fault(404, "missing"); return found; };
/** Every piece in the storage with its size. A piece appears there whole or not at all. */
const stored = async (id: string) => {
  const sizes = new Map<string, number>();
  for (let after: string | undefined; ; ) {
    const page = await listObjects(folder(id), env().r2.bucket, after);
    for (const { key, size } of page.objects) sizes.set(key.slice(folder(id).length), size);
    if (!(after = page.next)) return sizes;
  }
};
const have = (plan: Plan, sizes: Map<string, number>) => Object.fromEntries(plan.qualities.map(({ label }) => [label, plan.durations.flatMap((_, n) => (whole(sizes.get(`${label}/${pieceName(n)}`), 16, MAX_PIECE) ? [n] : []))]));
const shown = (u: VideoUpload) => ({ videoId: u._id, courseId: String(u.courseId), chapterId: String(u.chapterId), title: u.title, file: u.file, batch: u.batch, place: u.place });

const start = async (me: Me, input: Record<string, unknown>) => {
  const { courseId, chapterId, batch, place } = input;
  const file = (input.file ?? {}) as Record<string, unknown>;
  const title = cleanTitle(input.title);
  if (!isId(courseId) || !isId(chapterId) || typeof batch !== "string" || !/^[\w-]{1,40}$/.test(batch) || !whole(place, 0, 100_000)) throw bad();
  if (typeof file.name !== "string" || !file.name || !whole(file.size, 1, Number.MAX_SAFE_INTEGER) || typeof file.print !== "string" || !/^[0-9a-f]{64}$/.test(file.print)) throw bad();
  if (!title) throw new Fault(400, "titleBad");
  const all = await uploads();
  // The same file for the same chapter goes on where it stopped, also when its first answer was lost on the way. This comes
  // before every rule: what was allowed when it began is finished, whatever the super admin has changed since.
  const before = await all.findOne({ owner: oid(me.id), state: "open", chapterId: oid(chapterId), "file.print": file.print, "file.size": file.size });
  if (before) return resume(me, before._id);
  if (!(await settings()).uploadsOpen) throw new Fault(409, "uploadsOff");
  const rules = await videoRules();
  if (file.size > rules.maxGb * GB) throw new Fault(400, "tooBig", { max: rules.maxGb });
  if (!(await (await c("courses")).findOne({ _id: oid(courseId), "chapters._id": oid(chapterId) }, { projection: { _id: 1 } }))) throw new Fault(404, "chapterMissing");
  if ((await all.countDocuments({ owner: oid(me.id), state: "open" }, { limit: MAX_OPEN })) >= MAX_OPEN) throw new Fault(409, "tooMany");
  const now = new Date();
  const made: VideoUpload = { _id: randomUUID(), owner: oid(me.id), state: "open", keyHex: randomBytes(16).toString("hex"), courseId: oid(courseId), chapterId: oid(chapterId), title, batch, place, file: { name: file.name.slice(0, 300), size: file.size, print: file.print }, rules, at: now, touchedAt: now };
  try { await all.insertOne(made); } catch (error) {
    if (!isDuplicate(error)) throw error; // two tabs at the same moment
    const other = await all.findOne({ owner: made.owner, state: "open", chapterId: made.chapterId, "file.print": made.file.print });
    if (!other) throw error;
    return resume(me, other._id);
  }
  return { ...shown(made), key: made.keyHex, rules, plan: null, have: {} };
};
const resume = async (me: Me, id: unknown): Promise<Record<string, unknown>> => {
  const u = await mine(me, id);
  if (u.state === "done") return { done: true };
  if (u.state !== "open") throw new Fault(404, "missing");
  await (await uploads()).updateOne({ _id: u._id, state: "open" }, { $set: { touchedAt: new Date() } });
  return { ...shown(u), key: u.keyHex, rules: u.rules, plan: u.plan ?? null, have: u.plan ? have(u.plan, await stored(u._id)) : {} };
};
/** How the file is cut. It is told once and never changes, so pieces made on different days still fit together. */
const plan = async (me: Me, input: Record<string, unknown>) => {
  const u = await open(me, input.videoId);
  if (u.plan) return { plan: u.plan };
  const { durations, qualities } = input;
  if (!Array.isArray(durations) || !durations.length || durations.length > 20_000 || !durations.every((ms) => whole(ms, 1, 600_000)) || !Array.isArray(qualities) || !qualities.length || qualities.length > 5) throw bad();
  const read = qualities.map((q) => ({ label: q?.label, width: q?.width, height: q?.height }));
  if (!read.every((q) => typeof q.label === "string" && LABEL.test(q.label) && whole(q.width, 2, 16_384) && whole(q.height, 2, 16_384)) || new Set(read.map((q) => q.label)).size !== read.length) throw bad();
  if (read.some((q) => tooTall(q.width, q.height, u.rules.maxHeight))) throw new Fault(400, "tooTall", { max: u.rules.maxHeight });
  await (await uploads()).updateOne({ _id: u._id, state: "open", plan: { $exists: false } }, { $set: { plan: { durations, qualities: read }, touchedAt: new Date() } });
  return { plan: (await open(me, u._id)).plan };
};
const pieceOf = (u: VideoUpload, piece: unknown) => {
  const { q, n, size } = (piece ?? {}) as { q?: unknown; n?: unknown; size?: unknown };
  if (!u.plan || !u.plan.qualities.some(({ label }) => label === q) || !whole(n, 0, u.plan.durations.length - 1) || !whole(size, 16, MAX_PIECE) || size % 16) throw bad();
  return { key: `${folder(u._id)}${q}/${pieceName(n)}`, size };
};
/** Addresses for finished pieces. Each allows one name and one exact size, and nothing else. */
const urls = async (me: Me, input: Record<string, unknown>) => {
  const u = await open(me, input.videoId);
  if (!Array.isArray(input.pieces) || !input.pieces.length || input.pieces.length > 60) throw bad();
  const pieces = input.pieces.map((piece) => pieceOf(u, piece));
  await (await uploads()).updateOne({ _id: u._id, state: "open" }, { $set: { touchedAt: new Date() } });
  return { urls: await Promise.all(pieces.map(({ key, size }) => uploadUrl(key, { bucket: env().r2.bucket, seconds: URL_SECONDS, headers: { "content-length": String(size) } }))) };
};
/** For a piece that comes through the app: where it may be put. Asked by the endpoint, never by a browser. */
const detour = async (me: Me, input: Record<string, unknown>) => {
  const { key, size } = pieceOf(await open(me, input.videoId), input);
  if (size > DETOUR_BYTES) throw bad();
  return { key };
};

const listOf = (u: VideoUpload, label: string) => [
  "#EXTM3U", "#EXT-X-VERSION:3", `#EXT-X-TARGETDURATION:${Math.ceil(Math.max(...u.plan!.durations) / 1000)}`, "#EXT-X-MEDIA-SEQUENCE:0", "#EXT-X-PLAYLIST-TYPE:VOD", "#EXT-X-INDEPENDENT-SEGMENTS",
  ...u.plan!.durations.flatMap((ms, n) => [`#EXT-X-KEY:METHOD=AES-128,URI="/stream/${u._id}/key",IV=0x${createHash("sha256").update(ivText(u.keyHex!, label, n)).digest("hex").slice(0, 32)}`, `#EXTINF:${(ms / 1000).toFixed(3)},`, pieceName(n)]),
  "#EXT-X-ENDLIST", "",
].join("\n");
/** Lectures of one choice keep the order they were chosen in, whichever is finished first. */
const placeOf = async (u: VideoUpload) => {
  const others = await (await uploads()).find({ batch: u.batch, owner: u.owner, chapterId: u.chapterId, state: "done" }, { projection: { place: 1 } }).toArray();
  if (!others.length) return undefined;
  const course = await (await c("courses")).findOne({ _id: u.courseId }, { projection: { "chapters._id": 1, "chapters.videos.videoId": 1 } });
  const videos = course?.chapters.find((ch) => same(ch._id, u.chapterId))?.videos ?? [];
  const at = (rows: typeof others) => rows.map((o) => videos.findIndex((v) => v.videoId === o._id)).filter((i) => i >= 0);
  const before = at(others.filter((o) => o.place < u.place));
  const after = at(others.filter((o) => o.place > u.place));
  return before.length ? Math.max(...before) + 1 : after.length ? Math.min(...after) : undefined;
};
/** All pieces there? Then the lists are written and the lecture appears. May be called again after a lost answer. */
const finish = async (me: Me, input: Record<string, unknown>) => {
  const u = await mine(me, input.videoId);
  if (u.state === "done") return { done: true };
  if (u.state !== "open" || !u.plan) throw new Fault(404, "missing");
  const { durations, qualities } = u.plan;
  const sizes = await stored(u._id);
  const there = have(u.plan, sizes);
  if (qualities.some(({ label }) => there[label]!.length !== durations.length)) throw new Fault(409, "incomplete", { have: there });
  if ([...sizes.values()].reduce((sum, size) => sum + size, 0) > u.rules.maxGb * GB * (qualities.length + 1)) throw new Fault(400, "tooBig", { max: u.rules.maxGb });
  // The busiest piece decides whether a line is fast enough. The last one is often too short to say anything.
  const bandwidth = (label: string) => Math.ceil(Math.max(...durations.slice(0, Math.max(1, durations.length - 1)).map((ms, n) => (sizes.get(`${label}/${pieceName(n)}`)! * 8000) / ms)));
  const made = qualities.map(({ label, width, height }) => ({ label, bandwidth: bandwidth(label), playlist: `${label}/playlist.m3u8`, resolution: `${width}x${height}` }));
  const headers = { "content-type": "application/vnd.apple.mpegurl" };
  await Promise.all(qualities.map(({ label }) => send("PUT", `${folder(u._id)}${label}/playlist.m3u8`, { body: listOf(u, label), headers })));
  await send("PUT", `${folder(u._id)}master.m3u8`, { body: ["#EXTM3U", ...made.flatMap((q) => [`#EXT-X-STREAM-INF:BANDWIDTH=${q.bandwidth},RESOLUTION=${q.resolution}`, q.playlist]), ""].join("\n"), headers });
  const lecture: Lecture = { _id: new ObjectId(), title: u.title, videoId: u._id, durationSeconds: Math.round(durations.reduce((sum, ms) => sum + ms, 0) / 1000), keyHex: u.keyHex!, documentsLocked: false, qualities: made };
  const outcome = await showLecture(me, String(u.courseId), String(u.chapterId), lecture, await placeOf(u));
  if (outcome === "chapterMissing") throw new Fault(404, "chapterMissing");
  await (await uploads()).updateOne({ _id: u._id }, { $set: { state: "done", touchedAt: new Date() }, $unset: { keyHex: "", plan: "" } });
  log.info("video.published", { video: u._id, admin: me.id, pieces: durations.length, qualities: qualities.length });
  return { done: true };
};
const drop = async (me: Me, input: Record<string, unknown>) => {
  const u = await mine(me, input.videoId).catch((error) => { if (error instanceof Fault && error.code === "missing") return null; throw error; });
  if (u?.state === "open") { await (await uploads()).updateOne({ _id: u._id, state: "open" }, { $set: { state: "dropped", touchedAt: new Date() } }); soon(REST_MS + 1000); }
  return { dropped: true };
};
const list = async (me: Me) => ({ uploads: (await (await uploads()).find({ owner: oid(me.id), state: "open" }).sort({ at: 1, place: 1 }).limit(MAX_OPEN).toArray()).map(shown) });

const DO: Record<string, (me: Me, input: Record<string, unknown>) => Promise<Record<string, unknown>>> = { open: list, start, resume: (me, input) => resume(me, input.videoId), plan, urls, detour, finish, drop };
export const adminVideos = async (ctx: Ctx, what: string, input: Record<string, unknown>): Promise<Reply> => {
  const me = await mustAdmin(ctx);
  const work = Object.hasOwn(DO, what) ? DO[what] : undefined;
  if (!work) return { status: 404, body: { code: "missing" } };
  try { return { status: 200, body: await work(me, input) }; } catch (error) {
    if (error instanceof Fault) return { status: error.status, body: { code: error.code, ...error.more } };
    throw error;
  }
};
/** Lectures somebody has worked on within the hour. Their course stays until they are finished or removed. */
export const videosComing = async (courseId: ObjectId) => (await uploads()).countDocuments({ courseId, state: "open", touchedAt: { $gt: new Date(Date.now() - HOUR) } });
/**
 * What may be put under an id from outside, by the folder of the encoding script. Under the id of an upload that began here:
 * nothing. Under that of a lecture: only what is missing, so the same folder can serve two courses and never write over one.
 */
export const mayPut = async (id: string): Promise<{ taken: boolean; there: Map<string, number> }> => {
  const none = new Map<string, number>();
  if (await (await uploads()).findOne({ _id: id.toLowerCase() }, { projection: { _id: 1 } })) return { taken: true, there: none };
  const used = await (await c("courses")).findOne({ "chapters.videos.videoId": { $in: [id, id.toLowerCase()] } }, { projection: { _id: 1 } });
  return { taken: false, there: used ? await stored(id.toLowerCase()) : none };
};

/**
 * Removes what given-up uploads left in the storage, a few pieces at a time. Only names under an id this file gave out, and
 * never one that a lecture uses. Answers true when more is waiting.
 */
export const cleanVideos = async (): Promise<boolean> => {
  const all = await uploads();
  const now = Date.now();
  await all.updateMany({ state: "open", touchedAt: { $lt: new Date(now - ABANDONED_DAYS * 24 * HOUR) } }, { $set: { state: "dropped" } });
  await all.deleteMany({ state: "done", touchedAt: { $lt: new Date(now - 30 * 24 * HOUR) } });
  let left = 40; // one call on Workers may only make fifty requests
  for (const u of await all.find({ state: "dropped", touchedAt: { $lt: new Date(now - REST_MS) } }).sort({ touchedAt: 1 }).limit(5).toArray()) {
    if (!UUID.test(u._id)) continue;
    if (await (await c("courses")).findOne({ "chapters.videos.videoId": u._id }, { projection: { _id: 1 } })) { await all.updateOne({ _id: u._id }, { $set: { state: "done" } }); continue; }
    const { objects, next } = await listObjects(folder(u._id), env().r2.bucket);
    const go = objects.slice(0, left);
    for (let i = 0; i < go.length; i += 6) await Promise.all(go.slice(i, i + 6).map(({ key }) => send("DELETE", key)));
    left -= go.length;
    if (next || go.length < objects.length || left <= 0) return true;
    // An address handed out just before may still be used until it runs out; only after that is the record forgotten.
    if (now - u.touchedAt.getTime() > (URL_SECONDS + 600) * 1000) await all.deleteOne({ _id: u._id });
  }
  return false;
};
