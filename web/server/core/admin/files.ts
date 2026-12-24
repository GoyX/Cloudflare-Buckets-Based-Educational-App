/**
 * The life of a course file, across the database and the storage. The two cannot share a transaction, so every
 * step leaves something the clean-up can finish: a record is written before its object, and marked "deleting"
 * before the object goes. Works on the same records and keys as today's app.
 */
import { createHash, randomBytes } from "node:crypto";
import { adminText } from "@/text/admin";
import { bytes as readable, fill } from "@/text/fill";
import { StorageError, bytesOf, copyObject, listObjects, send, sizeOf, uploadUrl } from "../../http/storage";
import { adminDid } from "../activity";
import { KINDS, courseChanged } from "../courses";
import { type Course, type FileRecord, ObjectId, c, isDuplicate, isId, oid } from "../db";
import { env } from "../env";
import { FILE_TYPES, TYPES, extensionOf } from "../file-types";
import { cleanText, safeFileName } from "../files";
import { findTarget } from "../files-policy";
import { inspectFile } from "../inspect";
import { Refused, type Source, fromBlocks, fromBuffer } from "../inspect/source";
import { background, log } from "../log";
import { filesChanged } from "../notify";
import { scanFile } from "../scan";
import { type Ctx, type Me, mustAdmin } from "../session";
import { settings } from "../site";

export const MAX_PER_LECTURE = 10;
const STAGING = "documents/staging/";
const FILES = "documents/files/";
const MB = 1024 * 1024;
type FaultKey = keyof ReturnType<typeof adminText>["fileFaults"];
/** What the admin is told. `forGood` means trying again cannot help, so the upload is thrown away. */
class Fault extends Error {
  code?: string;
  waivable?: boolean;
  forGood = false;
  constructor(public status: number, public key: FaultKey, public values: Record<string, string | number> = {}, more: { code?: string; waivable?: boolean; forGood?: boolean } = {}) { super(key); Object.assign(this, more); }
}
const lost = () => new Fault(404, "missing");
const need = (value: unknown) => { if (!isId(value)) throw new Fault(400, "badRequest"); return oid(value); };
const maybe = (value: unknown) => (value === undefined || value === null || value === "" ? null : need(value));

const bucket = () => env().r2.documentsBucket;
const newKey = (prefix: string) => prefix + randomBytes(24).toString("hex");
const files = () => c("coursedocuments");
const PLACES = { projection: { title: 1, documentsLocked: 1, "chapters._id": 1, "chapters.documentsLocked": 1, "chapters.videos._id": 1, "chapters.videos.documentsLocked": 1 } } as const;
const places = async (id: ObjectId) => (await c("courses")).findOne({ _id: id }, PLACES) as Promise<Course | null>;

const whyOff = (open: boolean): "offPublic" | "offScan" | "offUploads" | null => (!env().documents.private ? "offPublic" : env().documents.scanRequired && !env().documents.scanHost ? "offScan" : !open ? "offUploads" : null);
export interface Rules { extensions: string[]; zip: boolean; maxBytes: number; maxPerLecture: number; off: string | null }
export const rules = async (lang: "ar" | "en"): Promise<Rules> => {
  const { disabledFileTypes, maxUploadMb, uploadsOpen } = await settings();
  const on = FILE_TYPES.filter((type) => !disabledFileTypes.includes(type));
  const off = whyOff(uploadsOpen);
  return { extensions: on.filter((type) => type !== "zip"), zip: on.includes("zip"), maxBytes: maxUploadMb * MB, maxPerLecture: MAX_PER_LECTURE, off: off && adminText(lang).fileFaults[off] };
};

export interface AdminFile { id: string; chapterId: string | null; lectureId: string | null; title: string; description: string; originalName: string; ext: string; kind: string; size: number; published: boolean; locked: boolean; status: FileRecord["status"]; revision: number }
const view = (f: FileRecord): AdminFile => ({
  id: String(f._id), chapterId: f.chapterId ? String(f.chapterId) : null, lectureId: f.videoId ? String(f.videoId) : null, title: f.title, description: f.description ?? "", originalName: f.originalName ?? "", ext: f.ext, kind: KINDS[f.ext] ?? "file",
  size: f.size, published: f.published !== false, locked: !!f.locked, status: f.status, revision: f.revision ?? 0,
});
/** Every file of a course, with the locks around them. */
const listFiles = async (lang: "ar" | "en", courseId: string) => {
  const course = isId(courseId) ? await places(oid(courseId)) : null;
  if (!course) throw new Fault(404, "courseMissing");
  const rows = await (await files()).find({ courseId: course._id, status: { $ne: "deleting" }, replaces: { $in: [null] } as never }).sort({ sortOrder: 1, createdAt: 1 }).limit(5000).toArray();
  return { files: rows.map(view), locks: { course: !!course.documentsLocked, chapters: course.chapters.filter((ch) => ch.documentsLocked).map((ch) => String(ch._id)), lectures: course.chapters.flatMap((ch) => ch.videos ?? []).filter((v) => v.documentsLocked).map((v) => String(v._id)) }, rules: await rules(lang) };
};

// ---------------------------------------------------------------- deleting
const deleteKey = async (key: string, record: ObjectId) => {
  // Never remove an object another live record still points at.
  if (!(await (await files()).findOne({ objectKey: key, status: { $ne: "deleting" }, _id: { $ne: record } }, { projection: { _id: 1 } }))) await send("DELETE", key, { bucket: bucket() });
};
/** Objects first, then the record: after a failure the record stays, and the clean-up tries again. */
const destroy = async (record: Pick<FileRecord, "_id" | "stagingKey" | "objectKey">) => {
  if (record.stagingKey) await deleteKey(record.stagingKey, record._id);
  if (record.objectKey) await deleteKey(record.objectKey, record._id);
  await (await files()).deleteOne({ _id: record._id });
};
const drain = async (filter: object) => {
  let done = 0;
  for (const record of await (await files()).find({ ...filter, status: "deleting" }).limit(500).toArray()) {
    try { await destroy(record); done++; } catch (err) { log.warn("files.delete_retry_later", { file: String(record._id), err }); }
  }
  return done;
};
const markDeleting = async (filter: object) => (await files()).updateMany({ status: { $ne: "deleting" }, ...filter }, { $set: { status: "deleting", updatedAt: new Date() }, $unset: { slot: 1 } });
/** Students lose access at the first step; the storage is emptied right after. */
export const purgeFiles = async (filter: object) => { await markDeleting(filter); await drain(filter); };

// ---------------------------------------------------------------- uploading
/**
 * A lecture has ten numbered slots and the database refuses two records in one slot, so uploads that start at
 * the same moment cannot get past the limit.
 */
const insertInSlot = async (record: FileRecord) => {
  const all = await files();
  const used = new Set((await all.find({ videoId: record.videoId, slot: { $exists: true } }, { projection: { slot: 1 } }).toArray()).map((f) => f.slot));
  for (let slot = 0; slot < MAX_PER_LECTURE; slot++) {
    if (used.has(slot)) continue;
    try { await all.insertOne({ ...record, slot }); return; } catch (error) { if (!isDuplicate(error)) throw error; }
  }
  throw new Fault(409, "lectureFull", { max: MAX_PER_LECTURE });
};

const reserve = async (ctx: Ctx, me: Me, input: Record<string, unknown>) => {
  const off = whyOff((await settings()).uploadsOpen);
  if (off) throw new Fault(off === "offUploads" ? 403 : 503, off);
  const courseId = need(input.courseId);
  let chapterId = maybe(input.chapterId);
  let videoId = maybe(input.lectureId);
  const replaceId = maybe(input.replaceId);
  const { filename, size } = input;
  if (typeof filename !== "string" || !filename || filename.length > 255) throw new Fault(400, "badName");
  const { extensions, maxBytes } = await rules(ctx.lang);
  const ext = extensionOf(filename);
  if (!extensions.includes(ext)) throw new Fault(400, "badType");
  if (!Number.isSafeInteger(size) || (size as number) <= 0) throw new Fault(400, "empty");
  if ((size as number) > maxBytes) throw new Fault(413, "tooBig", { max: readable(maxBytes) });
  const course = await places(courseId);
  if (!course) throw lost();
  const all = await files();
  const old = replaceId && (await all.findOne({ _id: replaceId, courseId, status: "ready" }));
  if (replaceId && !old) throw lost();
  if (old) { chapterId = old.chapterId ?? null; videoId = old.videoId ?? null; }
  if (!findTarget(course, { chapterId, videoId })) throw lost();

  const name = safeFileName(filename, 255);
  const now = new Date();
  const [last] = old ? [] : await all.find({ courseId, chapterId, videoId }, { projection: { sortOrder: 1 } }).sort({ sortOrder: -1 }).limit(1).toArray();
  const record: FileRecord = {
    _id: new ObjectId(), courseId, chapterId, videoId,
    title: old ? old.title : cleanText(input.title, 160) || cleanText(name.replace(/\.[A-Za-z0-9]{1,8}$/, ""), 160) || "file", description: old ? (old.description ?? "") : cleanText(input.description, 500),
    originalName: name, ext, mimeType: TYPES[ext]!.mime, size: size as number, objectKey: newKey(FILES), stagingKey: newKey(STAGING), status: "pending", published: input.published !== false, locked: false,
    sortOrder: last ? (last.sortOrder ?? 0) + 1 : 0, announce: "new", revision: 0, uploadedBy: me._id, ...(old ? { replaces: old._id, replacesRevision: old.revision ?? 0 } : {}), createdAt: now, updatedAt: now, __v: 0,
  };
  if (videoId && !old) await insertInSlot(record);
  else await all.insertOne(record);
  try {
    // The length and type are signed with the address, so the storage refuses anything else.
    const headers = { "content-type": record.mimeType };
    const url = await uploadUrl(record.stagingKey!, { bucket: bucket(), seconds: env().documents.uploadSeconds, headers: { ...headers, "content-length": String(size) } });
    return { status: 201, body: { file: view(record), upload: { url, headers } } };
  } catch (error) {
    await purgeFiles({ _id: record._id });
    throw error;
  }
};

/** Small files whole, large ones in blocks. Either way the fingerprint is made of the same bytes the checks saw. */
const openStored = async (key: string, size: number): Promise<{ file: Source; checksum: string }> => {
  const load = (at: number, length: number) => bytesOf(key, bucket(), at, length);
  const file = size <= 24 * MB ? fromBuffer(await load(0, size)) : fromBlocks(size, load);
  if (file.size !== size) throw new Fault(422, "wrongSize", {}, { forGood: true });
  const hash = createHash("sha256");
  for (let at = 0; at < size; at += 4 * MB) hash.update(await file.read(at, 4 * MB));
  return { file, checksum: hash.digest("hex") };
};
const malware = async (file: Source) => {
  const result = await scanFile(file).catch((err) => { log.error("files.scan_failed", { err }); throw new Fault(503, "scanFailed"); });
  if (result.status === "infected") { log.warn("files.malware_rejected", { signature: result.signature }); throw new Fault(422, "infected", {}, { forGood: true }); }
  return result.status;
};

const publishNew = async (claim: FileRecord, fields: Partial<FileRecord>) => {
  const file = await (await files()).findOneAndUpdate({ _id: claim._id, status: "processing" }, { $set: { status: "ready", ...fields, updatedAt: new Date() } }, { returnDocument: "after" });
  if (!file) { await destroy(claim); throw new Fault(409, "deletedMeanwhile"); }
  await send("DELETE", claim.stagingKey!, { bucket: bucket() }).catch((err) => log.warn("files.staging_left", { err }));
  return file;
};
/** Puts the new bytes under an existing file, which keeps its address, order and locks. */
const publishReplacement = async (claim: FileRecord, fields: Partial<FileRecord>) => {
  const all = await files();
  const before = await all.findOne({ _id: claim.replaces! });
  const file = before && (await all.findOneAndUpdate(
    { _id: before._id, status: "ready", revision: claim.replacesRevision },
    // Readers never told about the old file still have a new one in front of them.
    { $set: { objectKey: claim.objectKey, ext: claim.ext, mimeType: claim.mimeType, size: claim.size, originalName: claim.originalName, uploadedBy: claim.uploadedBy, announce: before.announce ?? "updated", ...fields, updatedAt: new Date() }, $inc: { revision: 1 } },
    { returnDocument: "after" },
  ));
  if (!before || !file) throw new Fault(409, "replacedMeanwhile", {}, { forGood: true });
  // Only now that the new object is recorded does the upload's own record take the old one with it.
  await all.updateOne({ _id: claim._id }, { $set: { status: "deleting", objectKey: before.objectKey }, $unset: { replaces: 1 } });
  await destroy({ _id: claim._id, stagingKey: claim.stagingKey, objectKey: before.objectKey }).catch((err) => log.warn("files.delete_retry_later", { err }));
  return file;
};

/** The browser says the upload is finished. Trust nothing: verify, inspect, then publish. */
const complete = async (me: Me, id: string, trusted: boolean) => {
  const all = await files();
  const _id = need(id);
  const claim = await all.findOneAndUpdate({ _id, status: "pending" }, { $set: { status: "processing", updatedAt: new Date() } }, { returnDocument: "after" });
  if (!claim) {
    const existing = await all.findOne({ _id });
    if (existing?.status === "ready") return { status: 200, body: { file: view(existing) } }; // asked again after a lost reply
    if (existing?.status === "processing") throw new Fault(409, "processing", {}, { code: "processing" });
    throw lost();
  }
  try {
    const course = await places(claim.courseId);
    if (!course || !findTarget(course, claim)) throw new Fault(404, "placeGone", {}, { forGood: true });
    const size = await sizeOf(claim.stagingKey!, bucket());
    if (size === null) throw new Fault(409, "notArrived", {}, { code: "missing" });
    if (size !== claim.size) throw new Fault(422, "wrongSize", {}, { forGood: true });
    // What is checked is a copy the uploader has no address for, so it cannot change afterwards.
    await copyObject(claim.stagingKey!, claim.objectKey, bucket());
    const { file, checksum } = await openStored(claim.objectKey, claim.size);
    const waived = await inspectFile(file, claim.ext, trusted).catch((error) => {
      if (!(error instanceof Refused)) throw error;
      // Recorded so that a file refused by mistake can be traced to the rule that did it. Never a file's name.
      log.info("files.refused", { file: id, ext: claim.ext, reason: error.code, detail: error.code === "script" ? error.detail : undefined });
      throw new Fault(422, error.code, { detail: error.detail ?? "" }, { code: error.code, waivable: error.waivable, forGood: true });
    });
    if (waived) log.info("files.check_overruled", { file: id, reason: waived, admin: me.id });
    const scan = await malware(file);
    const twin = await all.findOne({ courseId: claim.courseId, chapterId: claim.chapterId, videoId: claim.videoId, status: "ready", checksum, _id: { $ne: claim.replaces ?? claim._id } }, { projection: { _id: 1 } });
    if (twin) throw new Fault(409, "duplicate", {}, { forGood: true });
    const done = claim.replaces ? await publishReplacement(claim, { checksum, scan }) : await publishNew(claim, { checksum, scan });
    filesChanged();
    background("adminDid", () => adminDid(me, "file_published", { target: done.title, courseId: done.courseId }));
    return { status: 200, body: { file: view(done) } };
  } catch (error) {
    if (error instanceof Fault && error.forGood) await purgeFiles({ _id });
    // The storage or the scanner hiccuped: the upload is kept, so finishing it can be tried again.
    else await all.updateOne({ _id, status: "processing" }, { $set: { status: "pending", updatedAt: new Date() } });
    // Deleted while this ran? Then no record remembers the copy made above.
    if (!(await all.findOne({ _id }, { projection: { _id: 1 } }))) await deleteKey(claim.objectKey, _id).catch((err) => log.warn("files.copy_left", { err }));
    throw error;
  }
};

// ---------------------------------------------------------------- managing
const update = async (me: Me, id: string, input: Record<string, unknown>) => {
  const _id = need(id);
  const { revision } = input;
  const set: Partial<FileRecord> = {};
  if (!Number.isInteger(revision)) throw new Fault(400, "badRequest");
  if (input.title !== undefined) { set.title = cleanText(input.title, 160); if (!set.title) throw new Fault(400, "titleMissing"); }
  if (input.description !== undefined) set.description = cleanText(input.description, 500);
  for (const flag of ["locked", "published"] as const) {
    if (input[flag] === undefined) continue;
    if (typeof input[flag] !== "boolean") throw new Fault(400, "badRequest");
    set[flag] = input[flag];
  }
  if (!Object.keys(set).length) throw new Fault(400, "badRequest");
  const all = await files();
  const file = await all.findOneAndUpdate({ _id, status: "ready", revision: revision as number }, { $set: { ...set, updatedAt: new Date() }, $inc: { revision: 1 } }, { returnDocument: "after" });
  if (!file) throw (await all.findOne({ _id, status: "ready" }, { projection: { _id: 1 } })) ? new Fault(409, "changedMeanwhile") : lost();
  if (set.published === true || set.locked === false) filesChanged();
  background("adminDid", () => adminDid(me, "file_updated", { target: file.title, courseId: file.courseId }));
  return { status: 200, body: { file: view(file) } };
};
const remove = async (me: Me, id: string) => {
  const file = await (await files()).findOne({ _id: need(id) });
  if (!file || file.status === "deleting") throw lost();
  await purgeFiles({ $or: [{ _id: file._id }, { replaces: file._id }] });
  // Giving up an unfinished upload is not worth a line in the history.
  if (file.status === "ready") background("adminDid", () => adminDid(me, "file_deleted", { target: file.title, courseId: file.courseId }));
  return { status: 200, body: { ok: true } };
};
const reorder = async (input: Record<string, unknown>) => {
  const place = { courseId: need(input.courseId), chapterId: maybe(input.chapterId), videoId: maybe(input.lectureId) };
  const { ids } = input;
  if (!Array.isArray(ids) || !ids.length || ids.length > 500 || !ids.every(isId) || new Set(ids).size !== ids.length) throw new Fault(400, "badRequest");
  const all = await files();
  const here = new Set((await all.find({ ...place, status: { $ne: "deleting" } }, { projection: { _id: 1 } }).toArray()).map((f) => String(f._id)));
  if (!ids.every((id) => here.has(id))) throw new Fault(400, "listChanged");
  await all.bulkWrite(ids.map((id, i) => ({ updateOne: { filter: { _id: oid(id) }, update: { $set: { sortOrder: i } } } })));
  return { status: 200, body: { ok: true } };
};
/** Locks or opens the files of a whole course, chapter or lecture. Watching is not touched. */
const setLock = async (me: Me, input: Record<string, unknown>) => {
  const courseId = need(input.courseId);
  const chapterId = maybe(input.chapterId);
  const videoId = maybe(input.lectureId);
  const { locked } = input;
  if (typeof locked !== "boolean" || (videoId && !chapterId)) throw new Fault(400, "badRequest");
  const course = await places(courseId);
  if (!course || !findTarget(course, { chapterId, videoId })) throw lost();
  const courses = await c("courses");
  if (videoId) await courses.updateOne({ _id: courseId }, { $set: { "chapters.$[ch].videos.$[v].documentsLocked": locked } }, { arrayFilters: [{ "ch._id": chapterId }, { "v._id": videoId }] });
  else if (chapterId) await courses.updateOne({ _id: courseId, "chapters._id": chapterId }, { $set: { "chapters.$.documentsLocked": locked } });
  else await courses.updateOne({ _id: courseId }, { $set: { documentsLocked: locked } });
  courseChanged(courseId);
  if (!locked) filesChanged();
  background("adminDid", () => adminDid(me, locked ? "files_locked" : "files_unlocked", { target: course.title, courseId }));
  return { status: 200, body: { ok: true } };
};

/** The endpoints behind the file manager. Answers a status and a body, with problems already in the admin's language. */
export const adminFiles = async (ctx: Ctx, what: string, id: string, input: Record<string, unknown> = {}): Promise<{ status: number; body: object }> => {
  const me = await mustAdmin(ctx);
  try {
    if (what === "list") return { status: 200, body: await listFiles(ctx.lang, id) };
    if (what === "uploads") return await reserve(ctx, me, input);
    if (what === "complete") return await complete(me, id, input.trusted === true);
    if (what === "update") return await update(me, id, input);
    if (what === "delete") return await remove(me, id);
    if (what === "reorder") return await reorder(input);
    if (what === "locks") return await setLock(me, input);
    throw lost();
  } catch (error) {
    const t = adminText(ctx.lang).fileFaults;
    if (error instanceof Fault) return { status: error.status, body: { error: fill(t[error.key], error.values).replace(/ \(\)$/, ""), code: error.code, waivable: error.waivable } };
    log.error("files.failed", { what, err: error });
    return { status: error instanceof StorageError ? 503 : 500, body: { error: error instanceof StorageError ? t.storageAway : t.unknown } };
  }
};

// ---------------------------------------------------------------- cleaning up
const DAY = 86_400_000;
const sweep = async (prefix: string) => {
  let after: string | undefined;
  let removed = 0;
  do {
    const page = await listObjects(prefix, bucket(), after);
    for (const { key, at } of page.objects) {
      if (!key.startsWith(prefix) || !at || Date.now() - at < DAY) continue;
      if (await (await files()).findOne({ $or: [{ objectKey: key }, { stagingKey: key }] }, { projection: { _id: 1 } })) continue;
      await send("DELETE", key, { bucket: bucket() });
      removed++;
    }
    after = page.next;
  } while (after);
  return removed;
};
/** Safe to repeat, and to run on several servers at once. */
export const cleanFiles = async () => {
  // Uploads nobody finished, then files whose course, chapter or lecture is gone.
  await markDeleting({ status: { $in: ["pending", "processing"] }, updatedAt: { $lt: new Date(Date.now() - env().documents.pendingMinutes * 60_000) } });
  const all = await files();
  for (const { _id: courseId } of await all.aggregate<{ _id: ObjectId }>([{ $match: { status: { $ne: "deleting" } } }, { $group: { _id: "$courseId" } }]).toArray()) {
    // The files are read before the course: a lecture added in between must not make its new file look lost.
    const mine = await all.find({ courseId, status: { $ne: "deleting" } }, { projection: { chapterId: 1, videoId: 1 } }).toArray();
    const course = await places(courseId);
    const homeless = mine.filter((f) => !course || !findTarget(course, f)).map((f) => f._id);
    if (homeless.length) await markDeleting({ _id: { $in: homeless } });
  }
  const deleted = await drain({});
  // Objects no record mentions: only temporary ones, unless asked. A finished file that is unknown here may belong
  // to another copy of the app sharing the bucket, and deleting it cannot be undone.
  const swept = (await sweep(STAGING)) + (env().documents.sweepAll ? await sweep(FILES) : 0);
  if (deleted || swept) log.info("files.cleaned", { deleted, swept });
};
