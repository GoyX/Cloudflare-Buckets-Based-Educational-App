import { type Collection, type Db, type Document, MongoClient, ObjectId, type IndexDescription } from "mongodb";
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
export interface User { _id: ObjectId; userName: string; email: string; password: string; courses: ObjectId[]; verified: boolean; userId?: number; deactivatedAt?: Date | null; admin?: boolean; sessionLimitExempt?: boolean; lang?: string; newsSeen?: string; newsClosed?: string[]; quiet?: { categories?: string[]; from?: number; to?: number }; noMail?: boolean; mfa?: { secret: string; on: boolean; codes: string[]; lastStep?: number }; createdAt: Date; updatedAt: Date; __v?: number }
export interface Session { sessionId: string; ip?: string; deviceId?: string; userAgent?: string; createdAt: Date; lastSeenAt: Date; mfaAt?: Date }
export interface SessionGroup { _id: ObjectId; userId: ObjectId; sessions: Session[] }
export interface Progress { _id: ObjectId; userId: ObjectId; courseId: ObjectId; lectureId: ObjectId; views?: number; watchSeconds?: number; duration?: number; b?: Record<string, number>; firstAt?: Date; lastAt?: Date; completedAt?: Date; doneAt?: Date; /** the student said so, rather than the player */ markedAt?: Date; /** the student took "finished" back; it holds until the end is reached again */ reopenedAt?: Date; position?: number; positionAt?: Date }
export interface FileRecord { _id: ObjectId; courseId: ObjectId; chapterId: ObjectId | null; videoId: ObjectId | null; title: string; description?: string; originalName?: string; ext: string; mimeType: string; size: number; checksum?: string; objectKey: string; stagingKey?: string; status: "pending" | "processing" | "ready" | "deleting"; published?: boolean; locked?: boolean; sortOrder?: number; slot?: number; revision?: number; scan?: string; announce?: "new" | "updated"; uploadedBy?: ObjectId; replaces?: ObjectId | null; replacesRevision?: number; createdAt: Date; updatedAt: Date; __v?: number }
export interface Notice { _id: ObjectId; userId: ObjectId; kind: "files" | "lecture" | "status" | "support" | "payment" | "news" | "chat"; groupKey: string; courseId: ObjectId | null; subject: string; detail: string; url: string; count: number; updated?: boolean; unread: boolean; readAt?: Date; at: Date; expiresAt: Date; createdAt: Date; updatedAt: Date }

/** One message to one address and what became of it. The text itself is never kept: it holds links that open an account. */
export type MailKind = "verify" | "reset" | "changed" | "support" | "bulk" | "test" | "other";
export type MailStatus = "queued" | "sending" | "sent" | "delayed" | "delivered" | "failed" | "suppressed" | "bounced" | "complained" | "skipped";
/** Why it did not arrive: the domain is refused, no such address, the box is full, the provider holds the address back, it never left, somebody called it spam, or nobody said. */
export type MailWhy = "refused" | "noAddress" | "full" | "suppressed" | "notSent" | "spam" | "unknown";
export interface MailRow { _id: ObjectId; kind: MailKind; userId: ObjectId | null; to: string; domain: string; status: MailStatus; via?: "resend" | "gmail"; providerId?: string; why?: MailWhy; detail?: string; at: Date; changedAt: Date; sentAt?: Date; checkAt?: Date | null; checks?: number; again?: boolean; campaignId?: ObjectId; batch?: string }

/** A chat between one super admin and one admin. `rev` counts its changes; `read` is the last message each side has seen. */
export interface Chat { _id: ObjectId; superId: ObjectId; adminId: ObjectId; rev: number; locked: boolean; /** everything up to this change was cleared by the super admin */ cleared?: number; last?: { seq: number; side: "super" | "admin"; text: string; at: Date }; unread: Record<"super" | "admin", number>; read: Record<"super" | "admin", number>; typing?: Partial<Record<"super" | "admin", Date>>; createdAt: Date; updatedAt: Date }
export interface ChatMessage { _id: ObjectId; chatId: ObjectId; seq: number; rev: number; side: "super" | "admin"; key: string; text: string; at: Date; removed?: boolean }

interface Collections {
  chats: Chat; chatmessages: ChatMessage; chatpresence: { _id: ObjectId; at: Date; with?: ObjectId | null; withAt?: Date; /** kept by an open connection, which also says when it ends */ live?: boolean };
  mails: MailRow;
  users: User; courses: Course; sessiongroups: SessionGroup; lectureprogresses: Progress; coursedocuments: FileRecord; notifications: Notice;
}
type Known = keyof Collections;
/** `await c("users")`: a collection with its type. Names are the ones today's app created. */
export const c = async <K extends Known | (string & {})>(name: K): Promise<Collection<K extends Known ? Collections[K] : Document>> => (await db()).collection(name) as never;

const ID = /^[0-9a-f]{24}$/i;
export const isId = (value: unknown): value is string => typeof value === "string" && ID.test(value);
export const oid = (value: string) => new ObjectId(value);
export const same = (a: unknown, b: unknown) => String(a) === String(b);

/**
 * Exactly the indexes the Express app makes (src/models), then the new ones. One that exists already is left alone; nothing
 * is changed or removed. The unique ones are rules the code relies on, such as one account per address.
 */
const DAY = 86_400;
const INDEXES: Record<string, IndexDescription[]> = {
  users: [{ key: { email: 1 }, unique: true }, { key: { userId: 1 }, unique: true, sparse: true }],
  courses: [{ key: { "chapters.videos.videoId": 1 } }],
  sessiongroups: [{ key: { userId: 1 }, unique: true }, { key: { "sessions.sessionId": 1 } }],
  signins: [{ key: { userId: 1, at: -1 } }, { key: { at: 1 }, expireAfterSeconds: 180 * DAY }],
  otps: [{ key: { createdAt: 1 }, expireAfterSeconds: 600 }, { key: { otpUser: 1 } }],
  blocks: [{ key: { type: 1, value: 1 }, unique: true }],
  settings: [{ key: { key: 1 }, unique: true }],
  appstatuses: [{ key: { key: 1 }, unique: true }],
  adminactions: [{ key: { at: -1 } }],
  supporttickets: [{ key: { status: 1, createdAt: -1 } }],
  activitydays: [{ key: { day: 1, userId: 1, courseId: 1 }, unique: true }, { key: { courseId: 1, day: 1 } }, { key: { userId: 1, day: -1 } }, { key: { at: 1 }, expireAfterSeconds: 400 * DAY }],
  lectureprogresses: [{ key: { userId: 1, lectureId: 1 }, unique: true }, { key: { courseId: 1, lectureId: 1 } }, { key: { userId: 1, lastAt: -1 } }],
  coursedocuments: [
    { key: { courseId: 1, status: 1, sortOrder: 1 } }, { key: { status: 1, updatedAt: 1 } }, { key: { objectKey: 1 } },
    { key: { courseId: 1, announce: 1 }, partialFilterExpression: { announce: { $exists: true } } },
    { key: { videoId: 1, slot: 1 }, unique: true, partialFilterExpression: { slot: { $exists: true } } },
  ],
  videouploads: [{ key: { owner: 1, state: 1, at: 1 } }, { key: { state: 1, touchedAt: 1 } }, { key: { owner: 1, chapterId: 1, "file.print": 1 }, unique: true, partialFilterExpression: { state: "open" } }],
  filedownloads: [{ key: { userId: 1, documentId: 1 }, unique: true }, { key: { courseId: 1 } }],
  notifications: [
    { key: { userId: 1, at: -1 } }, { key: { userId: 1, unread: 1 } }, { key: { courseId: 1 } }, { key: { expiresAt: 1 }, expireAfterSeconds: 0 },
    { key: { userId: 1, groupKey: 1 }, unique: true, partialFilterExpression: { unread: true } },
  ],
  pushsubscriptions: [{ key: { endpoint: 1 }, unique: true }, { key: { userId: 1 } }, { key: { sessionId: 1 } }],
  ratelimits: [{ key: { until: 1 }, expireAfterSeconds: 0 }],
  paymentrequests: [{ key: { status: 1, at: 1 } }, { key: { userId: 1, courseId: 1 }, unique: true }],
  mails: [
    { key: { at: -1 } }, { key: { at: 1 }, name: "forget", expireAfterSeconds: 180 * DAY }, { key: { to: 1, at: -1 } }, { key: { userId: 1 } }, { key: { status: 1, at: -1 } }, { key: { domain: 1, at: -1 } },
    { key: { providerId: 1 }, sparse: true }, { key: { checkAt: 1 }, sparse: true }, { key: { campaignId: 1, userId: 1 }, unique: true, partialFilterExpression: { campaignId: { $exists: true } } },
  ],
  mailcampaigns: [{ key: { createdAt: -1 } }, { key: { status: 1 } }],
  announcements: [{ key: { id: 1 }, unique: true }],
  chats: [{ key: { superId: 1, adminId: 1 }, unique: true }, { key: { adminId: 1 } }],
  chatmessages: [{ key: { chatId: 1, seq: -1 } }, { key: { chatId: 1, rev: 1 } }, { key: { chatId: 1, key: 1 }, unique: true }],
  searchmisses: [{ key: { lastAt: 1 }, expireAfterSeconds: 90 * DAY }],
};
const ensureIndexes = (database: Db) => Promise.all(Object.entries(INDEXES).map(([name, all]) => database.collection(name).createIndexes(all).catch((err) => log.warn("db.indexes_failed", { collection: name, err }))));
/** A unique index refused a second copy: somebody else was a moment faster. */
export const isDuplicate = (error: unknown) => (error as { code?: number })?.code === 11000;
/** Two requests can create the same line at once; the second one then updates it. */
export const upserting = async <T>(write: () => Promise<T>): Promise<T> => {
  try { return await write(); } catch (error) { if (!isDuplicate(error)) throw error; return write(); }
};
