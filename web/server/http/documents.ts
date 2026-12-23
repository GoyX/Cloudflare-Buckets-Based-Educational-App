/**
 * Course files. They are sent through here and not as public links, because a link would keep working after a
 * lock, a sign-out or a removed course. A long download is asked about again before every eight megabytes.
 */
import { ask } from "../ask";
import { env } from "../core/env";
import { background, log } from "../core/log";
import type { Ctx } from "../core/session";
import { text } from "@/text";
import { empty, json } from "./context";
import { StorageError, openObject } from "./storage";
import { flooded } from "./security";

const PIECE = 8 * 1024 * 1024;
/** How many downloads one student has running. Counted in each server's memory: it stops a runaway download tool, nothing more. */
const MAX_RUNNING = 6;
/** Student's session → its downloads, each with when it last moved on. One that was cut off without a word is forgotten after a while. */
const running = new Map<string, Map<object, number>>();
const FORGOTTEN = 5 * 60_000;
const takePlace = (session: string) => {
  const mine = running.get(session) ?? new Map<object, number>();
  for (const [one, at] of mine) if (Date.now() - at > FORGOTTEN) mine.delete(one);
  if (mine.size >= MAX_RUNNING) return null;
  const me = {};
  const moved = () => { mine.set(me, Date.now()); };
  moved();
  running.set(session, mine);
  return { moved, done: () => { mine.delete(me); if (!mine.size && running.get(session) === mine) running.delete(session); } };
};
export const contentDisposition = (name: string) => {
  const safe = name.toWellFormed();
  const ascii = safe.replace(/[^\x20-\x7e]/g, "_").replace(/["\\%;]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safe).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)}`;
};
/** null: send everything. "unsatisfiable": 416. Otherwise one range, both ends included. */
export const parseRange = (header: string | null, size: number) => {
  const [, first = "", last = ""] = /^bytes=(\d*)-(\d*)$/.exec((header ?? "").trim()) ?? [];
  if (!first && !last) return null;
  if (!first) return Number(last) === 0 ? "unsatisfiable" : { start: Math.max(0, size - Number(last)), end: size - 1 };
  const start = Number(first);
  if (last && Number(last) < start) return null;
  return start >= size ? "unsatisfiable" : { start, end: last ? Math.min(Number(last), size - 1) : size - 1 };
};

declare const FixedLengthStream: (new (length: number) => { readable: ReadableStream; writable: WritableStream }) | undefined;
const pipe = (length: number) => (typeof FixedLengthStream === "undefined" ? new TransformStream() : new FixedLengthStream(length));

export const documents = async (request: Request, path: string, ctx: Ctx): Promise<Response> => {
  const [, id, content] = /^\/documents\/([^/]+)(\/content)?$/.exec(path) ?? [];
  if (!id) return empty(404);
  const t = text(ctx.lang).files;
  const refuse = (status: number, reason: keyof typeof t.reasons, headers = {}) => json({ error: t.reasons[reason], reason }, status, headers);
  const wait = flooded("documents", ctx.token ?? ctx.ip, 600);
  if (wait) return refuse(429, "busy", { "retry-after": String(wait) });

  const range0 = /^bytes=0-/.test(request.headers.get("range") ?? "bytes=0-");
  const answer = await ask("fileAccess", ctx, id, !!content && range0 && request.method === "GET");
  if (!("value" in answer)) return refuse(503, "unavailable");
  if (answer.value.status !== 200) return refuse(answer.value.status, answer.value.reason);
  const { file } = answer.value;
  if (!content) return json({ id, name: file.name, size: file.size, type: file.type, etag: file.etag, session: file.session });

  const claimed = request.headers.get("x-download-session") ?? new URL(request.url).searchParams.get("s");
  if (claimed && claimed !== file.session) return refuse(401, "session_changed");
  const ifRange = request.headers.get("if-range");
  const range = ifRange && ifRange !== file.etag ? null : parseRange(request.headers.get("range"), file.size);
  if (range === "unsatisfiable") return empty(416, { "content-range": `bytes */${file.size}` });
  const { start, end } = range ?? { start: 0, end: file.size - 1 };
  const headers: Record<string, string> = {
    "content-type": file.type, "content-length": String(end - start + 1), "content-disposition": contentDisposition(file.name), "accept-ranges": "bytes", etag: file.etag,
    "cache-control": "private, no-store, no-transform", "content-security-policy": "default-src 'none'; sandbox", ...(range ? { "content-range": `bytes ${start}-${end}/${file.size}` } : {}),
  };
  if (request.method === "HEAD") return new Response(null, { status: range ? 206 : 200, headers });

  const place = takePlace(file.session);
  if (!place) return refuse(429, "busy", { "retry-after": "10" });
  request.signal.addEventListener("abort", place.done, { once: true });

  const part = (from: number) => openObject(file.key, { bucket: env().r2.documentsBucket, range: `bytes=${from}-${Math.min(from + PIECE - 1, end)}`, signal: request.signal });
  let first: Response;
  try {
    first = await part(start);
  } catch (error) {
    place.done();
    if (request.signal.aborted) return new Response(null, { status: 499 });
    log.warn("files.storage_failed", { file: id, err: error });
    return error instanceof StorageError && error.status === 404 ? refuse(404, "storage_missing") : refuse(503, "storage_unavailable");
  }
  const { readable, writable } = pipe(end - start + 1);
  const pump = async () => {
    await first.body!.pipeTo(writable, { preventClose: true });
    for (let from = start + PIECE; from <= end; from += PIECE) {
      place.moved();
      const again = await ask("fileAccess", ctx, id);
      // Not allowed any more, or not able to find out: stop, so the file stays incomplete.
      if (!("value" in again) || again.value.status !== 200 || again.value.file.etag !== file.etag) throw new Error("access ended");
      await (await part(from)).body!.pipeTo(writable, { preventClose: true });
    }
    await writable.close();
  };
  // The host has to know about it: Workers drops whatever is unfinished once the last byte has left, and the place would stay taken.
  background("download", () => pump().catch((err) => { if (!request.signal.aborted) log.info("files.download_stopped", { file: id, err }); return writable.abort(err).catch(() => {}); }).finally(place.done));
  return new Response(readable, { status: range ? 206 : 200, headers });
};
