/**
 * Private chat between a super admin and one admin. Each pair has its own; nobody else, another super admin included, can
 * read it. The super admin begins it, may lock it (the admin then only reads), and one switch in the settings turns all
 * chats off. Every call checks who is asking and which two people it is about; an id of a message or chat alone opens nothing.
 *
 * What happens is told at once over the open connection of both (core/live.ts), each side seeing its own view of it. `rev`
 * counts every change of a chat (a message, one taken back, clearing it), so a page that was away for a moment sees that
 * something is missing and asks only for that. Changes of one chat are written one after the other.
 */
import { adminDid } from "./activity";
import { type Chat, type ChatMessage, ObjectId, type User, c, isDuplicate, isId, oid, same, upserting } from "./db";
import { throttle } from "./limits";
import { connected, isHere, isReading, tell, wires } from "./live";
import { background } from "./log";
import { chatMessage, chatRead } from "./notify";
import { type Ctx, type Me, isAdmin, isSuper, mustAdmin } from "./session";
import { settings } from "./site";
import { env } from "./env";

type Side = "super" | "admin";
export const CHAT_MAX = 4000;
const PAGE = 40;
/** For an app that cannot hold a connection open and asks instead: how long one question counts as being there. */
const ONLINE_MS = 45_000;
const TYPING_MS = 6000;
const other = (side: Side): Side => (side === "super" ? "admin" : "super");

export interface Bubble { id: string; seq: number; rev: number; mine: boolean; text: string; at: string; key?: string; removed?: true }
export interface Person { id: string; name: string; number: number | null; online: boolean; seenAt: string | null; typing: boolean; unread: number; last: { text: string; mine: boolean; at: string; read: boolean } | null; locked: boolean; started: boolean }
export interface Thread { with: string; locked: boolean; started: boolean; /** the last message of mine that the other one has seen */ read: number; /** everything up to this change was cleared */ cleared: number; messages: Bubble[]; more: boolean }

/** One change of a chat at a time, so that nobody reads message 6 before message 5 is there. */
const queues = new Map<string, Promise<unknown>>();
const inTurn = <T>(id: string, work: () => Promise<T>): Promise<T> => {
  const mine = (queues.get(id) ?? Promise.resolve()).catch(() => {}).then(work);
  queues.set(id, mine);
  void mine.catch(() => {}).finally(() => { if (queues.get(id) === mine) queues.delete(id); });
  return mine;
};

const SHOWN = { projection: { userName: 1, userId: 1, email: 1, admin: 1, verified: 1, deactivatedAt: 1 } } as const;
type Shown = Pick<User, "_id" | "userName" | "userId" | "email" | "admin" | "verified" | "deactivatedAt">;
/** What is needed to know which side of a chat someone is on. */
type Party = Pick<Me, "_id" | "id" | "superAdmin">;
const sideOf = (me: Party): Side => (me.superAdmin ? "super" : "admin");
/** A super admin talks to admins, an admin to super admins. What someone was yesterday does not count. */
const fits = (me: Party, user: Shown | null) => !!user && (me.superAdmin ? isAdmin(user) && !isSuper(user) : isSuper(user));
const pair = (me: Party, id: ObjectId) => (me.superAdmin ? { superId: me._id, adminId: id } : { superId: id, adminId: me._id });
const partner = async (me: Me, id: unknown) => {
  const user = isId(id) ? ((await (await c("users")).findOne({ _id: oid(id) }, SHOWN)) as Shown | null) : null;
  return fits(me, user) ? user : null;
};

/* ---------- who is there ---------- */
const noted = new Map<string, { at: number; with: string }>();
/** `at`: when this person last had the app open; `with`: whose chat is on their screen, said only by the chat itself. */
const present = async (me: Me, now?: string) => {
  const before = noted.get(me.id);
  if (before && (now === undefined || before.with === now) && Date.now() - before.at < 15_000) return;
  if (noted.size > 1000) noted.clear();
  noted.set(me.id, { at: Date.now(), with: now ?? before?.with ?? "" });
  await upserting(async () => (await c("chatpresence")).updateOne({ _id: me._id }, { $set: { at: new Date(), live: false, ...(now === undefined ? {} : { with: now ? oid(now) : null, withAt: new Date() }) } }, { upsert: true }));
};

/** Someone with an open connection came to the front, or went away. Those who may talk to them see it at once. */
export const presence = async (me: Party) => {
  const at = new Date();
  await upserting(async () => (await c("chatpresence")).updateOne({ _id: me._id }, { $set: { at, live: true } }, { upsert: true }));
  noted.delete(me.id);
  const online = isHere(me.id);
  const partners = me.superAdmin ? new Set((await (await c("chats")).find({ superId: me._id }, { projection: { adminId: 1 } }).toArray()).map((chat) => String(chat.adminId))) : null;
  tell((who) => (partners ? who.admin && !who.superAdmin && partners.has(who.id) : who.superAdmin), { t: "person", id: me.id, online, seenAt: at.toISOString() });
};

const people = async (me: Party): Promise<Person[]> => {
  const side = sideOf(me);
  const chats = (await (await c("chats")).find(me.superAdmin ? { superId: me._id } : { adminId: me._id }).toArray()) as Chat[];
  const theirs = (chat: Chat) => (me.superAdmin ? chat.adminId : chat.superId);
  const users = (await (await c("users")).find(me.superAdmin ? { admin: true, email: { $nin: env().superAdmins } } : { _id: { $in: chats.map(theirs) } }, SHOWN).limit(300).toArray()) as Shown[];
  const now = Date.now();
  const kept = users.filter((user) => fits(me, user));
  const presence = await (await c("chatpresence")).find({ _id: { $in: kept.map((u) => u._id) } }).toArray();
  return kept.map((user): Person => {
    const chat = chats.find((x) => same(theirs(x), user._id));
    const there = presence.find((p) => same(p._id, user._id));
    const at = there?.at?.getTime() ?? 0;
    const last = chat?.last;
    return {
      id: String(user._id), name: user.userName, number: user.userId ?? null, online: isHere(String(user._id)) || (!there?.live && now - at < ONLINE_MS), seenAt: at ? new Date(at).toISOString() : null,
      typing: now - (chat?.typing?.[other(side)]?.getTime() ?? 0) < TYPING_MS, unread: chat?.unread[side] ?? 0,
      last: last ? { text: last.text, mine: last.side === side, at: last.at.toISOString(), read: (chat!.read[other(side)] ?? 0) >= last.seq } : null, locked: !!chat?.locked, started: !!chat,
    };
  }).sort((a, b) => (b.last?.at ?? "").localeCompare(a.last?.at ?? "") || a.name.localeCompare(b.name));
};
/** The number on the dashboard and its shortcut. */
export const unreadChats = async (me: Me): Promise<number> => {
  if (!me.admin || !(await settings()).chatOpen) return 0;
  return (await people(me)).reduce((n, x) => n + x.unread, 0);
};

/* ---------- one chat ---------- */
const bubble = (m: ChatMessage, side: Side): Bubble => ({ id: String(m._id), seq: m.seq, rev: m.rev, mine: m.side === side, text: m.text, at: m.at.toISOString(), ...(m.side === side ? { key: m.key } : {}), ...(m.removed ? { removed: true as const } : {}) });
const thread = async (me: Party, who: ObjectId, after: number): Promise<Thread> => {
  const side = sideOf(me);
  const id = String(who);
  const chat = (await (await c("chats")).findOne(pair(me, who))) as Chat | null;
  if (!chat) return { with: id, locked: false, started: false, read: 0, cleared: 0, messages: [], more: false };
  const all = await c("chatmessages");
  const rows = await inTurn(String(chat._id), () => (after > 0
    ? all.find({ chatId: chat._id, rev: { $gt: after } }).sort({ rev: 1 }).limit(200).toArray()
    : all.find({ chatId: chat._id, removed: { $ne: true } }).sort({ seq: -1 }).limit(PAGE + 1).toArray()));
  const more = !after && rows.length > PAGE;
  return { with: id, locked: chat.locked, started: true, read: chat.read[other(side)] ?? 0, cleared: chat.cleared ?? 0, messages: (after > 0 ? rows : rows.slice(0, PAGE).reverse()).map((m) => bubble(m, side)), more };
};

/** Both sides hear what changed, on every device where they have the app open. `changed`: the messages it is about. */
const share = async (chatId: ObjectId, changed: ChatMessage[] = []) => {
  const chat = (await (await c("chats")).findOne({ _id: chatId })) as Chat | null;
  if (!chat) return;
  const here = connected([String(chat.superId), String(chat.adminId)]);
  if (!here.length) return;
  const users = (await (await c("users")).find({ _id: { $in: [chat.superId, chat.adminId] } }, SHOWN).toArray()) as Shown[];
  const sup = users.find((u) => same(u._id, chat.superId)) ?? null;
  const admin = users.find((u) => same(u._id, chat.adminId)) ?? null;
  if (!isSuper(sup) || !isAdmin(admin)) return;
  await Promise.all(here.map(async (id) => {
    const me: Party = { _id: oid(id), id, superAdmin: same(id, chat.superId) };
    const partnerId = String(me.superAdmin ? chat.adminId : chat.superId);
    const side = sideOf(me);
    const all = await people(me);
    const now: Thread = { with: partnerId, locked: chat.locked, started: true, read: chat.read[other(side)] ?? 0, cleared: chat.cleared ?? 0, messages: changed.map((m) => bubble(m, side)), more: false };
    tell((who) => who.id === id && who.admin, { t: "chat", with: partnerId, person: all.find((p) => p.id === partnerId) ?? null, thread: now, chats: all.reduce((n, p) => n + p.unread, 0) });
  }));
};
const shared = (chatId: ObjectId, changed?: ChatMessage[]) => background("chatShared", () => share(chatId, changed));

type Reply = { status: number; body: object };
const says = (status: number, code: string, more: object = {}): Reply => ({ status, body: { code, ...more } });
const fine = (body: object = {}): Reply => ({ status: 200, body });
const number = (value: unknown) => (Number.isSafeInteger(value) && (value as number) > 0 ? (value as number) : 0);

const markRead = async (me: Me, chat: Chat, upTo: number) => {
  const side = sideOf(me);
  if (upTo <= (chat.read[side] ?? 0) && !chat.unread[side]) return;
  await inTurn(String(chat._id), async () => {
    const seen = Math.min(upTo, chat.rev);
    const left = await (await c("chatmessages")).countDocuments({ chatId: chat._id, side: other(side), seq: { $gt: seen }, removed: { $ne: true } });
    await (await c("chats")).updateOne({ _id: chat._id }, { $max: { [`read.${side}`]: seen }, $set: { [`unread.${side}`]: left } });
    shared(chat._id);
    if (!left) background("chatRead", () => chatRead(me._id, String(chat._id)));
  });
};

const sync = async (me: Me, body: Record<string, unknown>): Promise<Reply> => {
  const who = body.with === undefined ? null : await partner(me, body.with);
  if (body.with !== undefined && !who) return says(404, "gone");
  if (!isHere(me.id)) await present(me, who ? String(who._id) : "");
  if (who) {
    const chats = await c("chats");
    const chat = (await chats.findOne(pair(me, who._id))) as Chat | null;
    if (chat) {
      if (number(body.read)) await markRead(me, chat, number(body.read));
      if (body.typing === true && !(chat.locked && !me.superAdmin)) await chats.updateOne({ _id: chat._id }, { $set: { [`typing.${sideOf(me)}`]: new Date() } });
    }
  }
  const [all, now] = await Promise.all([people(me), who ? thread(me, who._id, number(body.after)) : null]);
  return fine({ people: all, thread: now });
};

const clean = (value: unknown) => (typeof value === "string" ? value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ").trim() : "");
const send = async (me: Me, body: Record<string, unknown>): Promise<Reply> => {
  const who = await partner(me, body.with);
  if (!who) return says(404, "gone");
  const text = clean(body.text);
  const { key } = body;
  if (!text || text.length > CHAT_MAX || typeof key !== "string" || !/^[a-z0-9-]{16,40}$/.test(key)) return says(400, "bad");
  const [chats, messages] = await Promise.all([c("chats"), c("chatmessages")]);
  const side = sideOf(me);
  const mine = pair(me, who._id);
  let chat = (await chats.findOne(mine)) as Chat | null;
  if (!chat) {
    if (!me.superAdmin) return says(409, "notStarted");
    const now = new Date();
    chat = (await upserting(() => chats.findOneAndUpdate(mine, { $setOnInsert: { rev: 0, locked: false, unread: { super: 0, admin: 0 }, read: { super: 0, admin: 0 }, createdAt: now, updatedAt: now } }, { upsert: true, returnDocument: "after" }))) as Chat;
  }
  const { _id } = chat;
  const found = await inTurn(String(_id), async (): Promise<{ made: ChatMessage; fresh: boolean } | Reply> => {
    // Sent again after a lost answer: it is there already.
    const before = (await messages.findOne({ chatId: _id, key })) as ChatMessage | null;
    if (before) return { made: before, fresh: false };
    const wait = await throttle("chat", me.id, 40, 60_000);
    if (wait) return says(429, "tooMany", { wait });
    const at = new Date();
    // The lock is part of the question, so a chat locked this very moment takes nothing more.
    const now = (await chats.findOneAndUpdate({ _id, ...(me.superAdmin ? {} : { locked: false }) }, { $inc: { rev: 1, [`unread.${other(side)}`]: 1 }, $set: { updatedAt: at }, $unset: { [`typing.${side}`]: 1 } }, { returnDocument: "after" })) as Chat | null;
    if (!now) return says(409, "locked");
    const made: ChatMessage = { _id: new ObjectId(), chatId: _id, seq: now.rev, rev: now.rev, side, key, text, at };
    try { await messages.insertOne(made); } catch (error) {
      await chats.updateOne({ _id }, { $inc: { [`unread.${other(side)}`]: -1 } });
      const twin = isDuplicate(error) ? ((await messages.findOne({ chatId: _id, key })) as ChatMessage | null) : null;
      if (!twin) throw error;
      return { made: twin, fresh: false };
    }
    await chats.updateOne({ _id }, { $set: { last: { seq: made.seq, side, text: text.replace(/\s+/g, " ").slice(0, 120), at } } });
    return { made, fresh: true };
  });
  if ("status" in found) return found;
  if (found.fresh) {
    shared(_id, [found.made]);
    background("chatMessage", async () => {
      if (isReading(String(who._id), me.id)) return; // it is on their screen already
      const there = await (await c("chatpresence")).findOne({ _id: who._id });
      if (there && same(there.with, me._id) && !there.live && Date.now() - (there.withAt?.getTime() ?? 0) < ONLINE_MS) return;
      await chatMessage(String(who._id), String(_id), { id: me.id, name: me.userName });
      // Read in this very moment: then there is nothing left to tell.
      if (!(await chats.findOne({ _id }))?.unread[other(side)]) await chatRead(who._id, String(_id));
    });
  }
  return fine({ message: bubble(found.made, side) });
};
const older = async (me: Me, body: Record<string, unknown>): Promise<Reply> => {
  const who = await partner(me, body.with);
  const chat = who && ((await (await c("chats")).findOne(pair(me, who._id))) as Chat | null);
  if (!chat || !number(body.before)) return says(404, "gone");
  const rows = await (await c("chatmessages")).find({ chatId: chat._id, seq: { $lt: number(body.before) }, removed: { $ne: true } }).sort({ seq: -1 }).limit(PAGE + 1).toArray();
  return fine({ messages: rows.slice(0, PAGE).reverse().map((m) => bubble(m, sideOf(me))), more: rows.length > PAGE });
};
/** One's own message, taken back on both sides. Its text is really gone; the place stays, so that the other screen hears of it. */
const remove = async (me: Me, body: Record<string, unknown>): Promise<Reply> => {
  const who = await partner(me, body.with);
  const [chats, messages] = await Promise.all([c("chats"), c("chatmessages")]);
  const chat = who && ((await chats.findOne(pair(me, who._id))) as Chat | null);
  if (!chat || !isId(body.id)) return says(404, "gone");
  const side = sideOf(me);
  return inTurn(String(chat._id), async () => {
    const mine = { _id: oid(body.id as string), chatId: chat._id, side, removed: { $ne: true } } as object;
    const message = (await messages.findOne(mine)) as ChatMessage | null;
    if (!message) return fine(); // taken back before
    const now = (await chats.findOneAndUpdate({ _id: chat._id }, { $inc: { rev: 1 } }, { returnDocument: "after" })) as Chat;
    await messages.updateOne(mine, { $set: { text: "", removed: true, rev: now.rev } });
    const last = (await messages.findOne({ chatId: chat._id, removed: { $ne: true } }, { sort: { seq: -1 } })) as ChatMessage | null;
    const unread = await messages.countDocuments({ chatId: chat._id, side, seq: { $gt: now.read[other(side)] ?? 0 }, removed: { $ne: true } });
    await chats.updateOne({ _id: chat._id }, { $set: { [`unread.${other(side)}`]: unread }, ...(last ? {} : { $unset: { last: 1 } }) });
    if (last) await chats.updateOne({ _id: chat._id }, { $set: { last: { seq: last.seq, side: last.side, text: last.text.replace(/\s+/g, " ").slice(0, 120), at: last.at } } });
    shared(chat._id, [{ ...message, text: "", removed: true, rev: now.rev }]);
    return fine();
  });
};
const lock = async (me: Me, body: Record<string, unknown>): Promise<Reply> => {
  if (!me.superAdmin) return says(403, "gone");
  const who = await partner(me, body.with);
  if (!who || typeof body.locked !== "boolean") return says(404, "gone");
  const { locked } = body;
  const now = new Date();
  await upserting(async () => (await c("chats")).updateOne(pair(me, who._id), { $set: { locked, updatedAt: now }, $setOnInsert: { rev: 0, unread: { super: 0, admin: 0 }, read: { super: 0, admin: 0 }, createdAt: now } }, { upsert: true }));
  const chat = await (await c("chats")).findOne(pair(me, who._id), { projection: { _id: 1 } });
  if (chat) shared(chat._id);
  background("adminDid", () => adminDid(me, locked ? "chat_locked" : "chat_opened", { target: who.userName, targetId: who._id }));
  return fine({ locked });
};

/** Only the super admin of this chat: every message of both sides is deleted for good. The chat itself and its lock stay. */
const clear = async (me: Me, body: Record<string, unknown>): Promise<Reply> => {
  if (!me.superAdmin) return says(403, "gone");
  const who = await partner(me, body.with);
  const [chats, messages] = await Promise.all([c("chats"), c("chatmessages")]);
  const chat = who && ((await chats.findOne(pair(me, who._id))) as Chat | null);
  if (!chat) return says(404, "gone");
  await inTurn(String(chat._id), async () => {
    const now = (await chats.findOneAndUpdate({ _id: chat._id }, { $inc: { rev: 1 } }, { returnDocument: "after" })) as Chat;
    // The messages go first: if this stops half way, it can simply be done again.
    await messages.deleteMany({ chatId: chat._id, seq: { $lte: now.rev } });
    await chats.updateOne({ _id: chat._id }, { $set: { cleared: now.rev, unread: { super: 0, admin: 0 }, updatedAt: new Date() }, $unset: { last: 1 } });
    await Promise.all([chat.superId, chat.adminId].map((id) => chatRead(id, String(chat._id))));
  });
  shared(chat._id);
  background("adminDid", () => adminDid(me, "chat_cleared", { target: who!.userName, targetId: who!._id }));
  return fine();
};
const read = async (me: Me, body: Record<string, unknown>): Promise<Reply> => {
  const who = await partner(me, body.with);
  const chat = who && ((await (await c("chats")).findOne(pair(me, who._id))) as Chat | null);
  if (!chat || !number(body.read)) return says(404, "gone");
  await markRead(me, chat, number(body.read));
  return fine();
};

const CALLS: Record<string, (me: Me, body: Record<string, unknown>) => Promise<Reply>> = { sync, send, older, remove, lock, read, clear };
/** Everything the open page asks for, over its connection or as a request. All of it may be asked again after a lost answer: a message carries a key of its own. */
export const chatCall = async (me: Me, what: string, body: Record<string, unknown>): Promise<Reply> => {
  const call = me.admin && Object.hasOwn(CALLS, what) ? CALLS[what] : undefined;
  if (!call) return says(404, "gone");
  if (!(await settings()).chatOpen) return says(409, "off");
  return call(me, body);
};
export const adminChat = async (ctx: Ctx, what: string, body: Record<string, unknown>): Promise<Reply> => chatCall(await mustAdmin(ctx), what, body);
/** "… is typing" goes straight to the other one and is written down nowhere. */
export const typing = async (me: Me, partnerId: string) => {
  if (!wires((x) => x.on && x.admin && x.id === partnerId).length || !(await settings()).chatOpen) return;
  const who = await partner(me, partnerId);
  const chat = who && ((await (await c("chats")).findOne(pair(me, who._id), { projection: { locked: 1 } })) as Chat | null);
  if (chat && (me.superAdmin || !chat.locked)) tell((x) => x.admin && x.id === partnerId, { t: "typing", with: me.id });
};
/** The page itself: with everything it needs, so that it is there at once. Null when there is no such person to talk to. */
export const chatPage = async (ctx: Ctx, who?: string) => {
  const me = await mustAdmin(ctx);
  const user = who === undefined ? null : await partner(me, who);
  if (who !== undefined && !user) return null;
  if (!(await settings()).chatOpen) return { open: false as const, superAdmin: me.superAdmin };
  const [all, now] = await Promise.all([people(me), user ? thread(me, user._id, 0) : null]);
  return { open: true as const, superAdmin: me.superAdmin, people: all, thread: now, max: CHAT_MAX };
};
/** When an account is deleted, its conversations go with it, for both sides. */
export const forgetChats = async (userId: ObjectId) => {
  const chats = await c("chats");
  const mine = { $or: [{ superId: userId }, { adminId: userId }] };
  const ids = (await chats.find(mine, { projection: { _id: 1 } }).toArray()).map((x) => x._id);
  await (await c("chatmessages")).deleteMany({ chatId: { $in: ids } });
  await chats.deleteMany(mine);
  await (await c("chatpresence")).deleteOne({ _id: userId });
  if (ids.length) await (await c("notifications")).deleteMany({ groupKey: { $in: ids.map((id) => `chat:${id}`) } });
};
