import { type Collection, type Db, type Document, MongoClient, ObjectId } from "mongodb";
import { env } from "./env";
import { log } from "./log";

export { ObjectId };

let opening: Promise<Db> | null = null;
let client: MongoClient | null = null;

/** The one connection of this process (on Workers: of the Durable Object). A failed attempt is forgotten, so the next request tries again. */
export const db = (): Promise<Db> =>
  (opening ??= (async () => {
    client = new MongoClient(env().mongoUri, { maxPoolSize: 10, minPoolSize: 1, serverSelectionTimeoutMS: 8000, connectTimeoutMS: 8000, socketTimeoutMS: 30_000, appName: "ohs-web" });
    try {
      await client.connect();
      const database = client.db();
      void ensureIndexes(database);
      void distance(database);
      return database;
    } catch (error) {
      opening = null;
      await client.close().catch(() => {});
      throw error;
    }
  })());
/** How far the database is, once per connection: on Workers the object may have been placed far from it (see host/worker.ts). */
const distance = async (database: Db) => {
  try {
    const all: number[] = [];
    for (let i = 0; i < 5; i++) { const from = Date.now(); await database.command({ ping: 1 }); all.push(Date.now() - from); }
    log.info("db.connected", { nearestMs: Math.min(...all) });
  } catch { /* the next real question reports what is wrong */ }
};
/** On Workers an object can start again beside what its predecessor left in memory. That connection is dead and may not be touched. */
export const forgetDb = () => { client = null; opening = null; };
export const closeDb = async () => { await client?.close(); opening = null; };

export interface Lecture { _id: ObjectId; title: string; videoId: string; durationSeconds?: number; keyHex: string; documentsLocked?: boolean; qualities: { label: string; bandwidth: number; playlist: string; resolution?: string }[] }
export interface Chapter { _id: ObjectId; chapTitle: string; videos: Lecture[]; documentsLocked?: boolean }
export interface Course { _id: ObjectId; title: string; description: string; price: number; learnPoint?: string[]; thumbnail?: string; students?: number; lang: string; hours: number; lecturesNumber?: number; chapters: Chapter[]; documentsLocked?: boolean; concepts?: Record<string, string[]>; createdAt: Date; updatedAt: Date; __v?: number }
export interface User { _id: ObjectId; userName: string; email: string; password: string; courses: ObjectId[]; verified: boolean; userId?: number; deactivatedAt?: Date | null; admin?: boolean; sessionLimitExempt?: boolean; lang?: string; quiet?: { categories?: string[]; from?: number; to?: number }; mfa?: { secret: string; on: boolean; codes: string[]; lastStep?: number }; createdAt: Date; updatedAt: Date; __v?: number }
export interface Session { sessionId: string; ip?: string; deviceId?: string; userAgent?: string; createdAt: Date; lastSeenAt: Date; mfaAt?: Date }
export interface SessionGroup { _id: ObjectId; userId: ObjectId; sessions: Session[] }
export interface Progress { _id: ObjectId; userId: ObjectId; courseId: ObjectId; lectureId: ObjectId; views?: number; watchSeconds?: number; duration?: number; b?: Record<string, number>; firstAt?: Date; lastAt?: Date; completedAt?: Date; doneAt?: Date; position?: number; positionAt?: Date }
export interface FileRecord { _id: ObjectId; courseId: ObjectId; chapterId: ObjectId | null; videoId: ObjectId | null; title: string; description?: string; originalName?: string; ext: string; mimeType: string; size: number; checksum?: string; objectKey: string; stagingKey?: string; status: "pending" | "processing" | "ready" | "deleting"; published?: boolean; locked?: boolean; sortOrder?: number; slot?: number; revision?: number; scan?: string; announce?: "new" | "updated"; uploadedBy?: ObjectId; replaces?: ObjectId | null; replacesRevision?: number; createdAt: Date; updatedAt: Date; __v?: number }
export interface Notice { _id: ObjectId; userId: ObjectId; kind: "files" | "lecture" | "status" | "support" | "payment"; groupKey: string; courseId: ObjectId | null; subject: string; detail: string; url: string; count: number; updated?: boolean; unread: boolean; readAt?: Date; at: Date; expiresAt: Date; createdAt: Date; updatedAt: Date }

interface Collections {
  users: User; courses: Course; sessiongroups: SessionGroup; lectureprogresses: Progress; coursedocuments: FileRecord; notifications: Notice;
}
type Known = keyof Collections;
/** `await c("users")`: a collection with its type. Names are the ones today's app created. */
export const c = async <K extends Known | (string & {})>(name: K): Promise<Collection<K extends Known ? Collections[K] : Document>> => (await db()).collection(name) as never;

const ID = /^[0-9a-f]{24}$/i;
export const isId = (value: unknown): value is string => typeof value === "string" && ID.test(value);
export const oid = (value: string) => new ObjectId(value);
export const same = (a: unknown, b: unknown) => String(a) === String(b);

/** Only what today's app does not have. Its own indexes already exist, and nothing here changes or removes one. */
const ensureIndexes = async (database: Db) => {
  try {
    await Promise.all([
      database.collection("ratelimits").createIndex({ until: 1 }, { expireAfterSeconds: 0 }),
      database.collection("paymentrequests").createIndexes([{ key: { status: 1, at: 1 } }, { key: { userId: 1, courseId: 1 }, unique: true }]),
      database.collection("lectureprogresses").createIndex({ userId: 1, lastAt: -1 }),
      database.collection("searchmisses").createIndex({ lastAt: 1 }, { expireAfterSeconds: 90 * 86_400 }),
    ]);
  } catch (err) {
    log.warn("db.indexes_failed", { err });
  }
};
/** A unique index refused a second copy: somebody else was a moment faster. */
export const isDuplicate = (error: unknown) => (error as { code?: number })?.code === 11000;
/** Two requests can create the same line at once; the second one then updates it. */
export const upserting = async <T>(write: () => Promise<T>): Promise<T> => {
  try { return await write(); } catch (error) { if (!isDuplicate(error)) throw error; return write(); }
};
