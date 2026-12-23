/** Downloads: the check in front of every byte of a course file. */
import * as activity from "./activity";
import { type FileRecord, c, isId, oid } from "./db";
import { type Reason, evaluate } from "./files-policy";
import { background, log } from "./log";
import { type Ctx, identify } from "./session";
import { sha256Hex } from "./tokens";

export interface Allowed { id: string; name: string; size: number; type: string; etag: string; key: string; session: string }
export type Access = { status: 200; file: Allowed } | { status: 401 | 403 | 404; reason: Reason | "revoked" };

const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
export const cleanText = (value: unknown, max: number) => String(value ?? "").replace(UNSAFE, " ").replace(/\s+/g, " ").trim().slice(0, max);
export const safeFileName = (value: string, max = 120) => cleanText(value, 400).replace(/[\\/:*?"<>|]+/g, "-").replace(/^[.\s-]+/, "").slice(0, max).trim() || "file";
const downloadName = (file: Pick<FileRecord, "title" | "ext">) => { const base = safeFileName(file.title); return base.toLowerCase().endsWith(`.${file.ext}`) ? base : `${base}.${file.ext}`; };

/** `count` is set for the request that begins a download, so later pieces and resumes are not counted again. */
export const fileAccess = async (ctx: Ctx, id: string, count = false): Promise<Access> => {
  const me = await identify(ctx);
  if (!me) return { status: 401, reason: "revoked" };
  if (!isId(id)) return { status: 404, reason: "not_found" };
  const file = await (await c("coursedocuments")).findOne({ _id: oid(id) });
  const course = file && (await (await c("courses")).findOne({ _id: file.courseId }, { projection: { documentsLocked: 1, "chapters._id": 1, "chapters.documentsLocked": 1, "chapters.videos._id": 1, "chapters.videos.documentsLocked": 1 } }));
  const access = evaluate({ file, course, admin: me.admin, enrolled: !!file && me.courses.includes(String(file.courseId)) });
  if (!file || !access.downloadable) {
    const reason = access.reason ?? "not_found";
    if (reason !== "not_found") log.info("authz.denied", { area: "files", reason, user: me.id });
    return { status: reason === "not_found" ? 404 : 403, reason };
  }
  if (count) background("downloaded", () => activity.downloaded(me, file));
  // `session` ties a download to the sign-in it began in, without revealing the session itself.
  return { status: 200, file: { id, name: downloadName(file), size: file.size, type: file.mimeType, etag: `"${file.checksum}"`, key: file.objectKey, session: sha256Hex(`download:${me.sessionId}`).slice(0, 16) } };
};
