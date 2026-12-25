/** Messages to support, and the words nobody could find. */
import { normalise } from "@/search/words";
import { adminDid } from "../activity";
import { c, isId, oid } from "../db";
import { background } from "../log";
import { ticketUpdated } from "../notify";
import { deskChanged } from "../shell";
import { ideas } from "../search";
import { MEDICAL, groupsOf } from "@/search/medical";
import { type Ctx, mustAdmin } from "../session";
import { type Did, PAGE, no, pageOf } from "./common";

export const tickets = async (ctx: Ctx, which: string, page: unknown) => {
  await mustAdmin(ctx);
  const filter = which === "resolved" || which === "all" ? which : "open";
  const now = pageOf(page);
  const all = await c("supporttickets");
  const [rows, open, resolved] = await Promise.all([all.find(filter === "all" ? {} : { status: filter }, { projection: { clientLog: 0, serverLog: 0, clientContext: 0 } }).sort({ createdAt: -1 }).skip((now - 1) * PAGE).limit(PAGE + 1).toArray(), all.countDocuments({ status: "open" }), all.countDocuments({ status: "resolved" })]);
  return { filter: filter as "open" | "resolved" | "all", open, resolved, page: now, more: rows.length > PAGE, items: rows.slice(0, PAGE).map((t) => ({ id: String(t._id), name: (t.userName ?? "") as string, number: (t.userId ?? null) as number | null, open: t.status === "open", page: t.pageLabel as string, issue: t.issueLabel as string, message: String(t.message).slice(0, 300), at: t.createdAt.toISOString() as string })) };
};

interface Line { t: string; l: string; p?: string; src?: string; m: string }
const lines = (list: unknown): Line[] => (Array.isArray(list) ? list.slice(-200).map((e) => ({ t: typeof e?.t === "string" ? e.t.slice(11, 19) : "", l: String(e?.l ?? ""), p: String(e?.p ?? e?.src ?? ""), m: String(e?.m ?? "") })) : []);
export const ticket = async (ctx: Ctx, id: string) => {
  await mustAdmin(ctx);
  const t = isId(id) ? await (await c("supporttickets")).findOne({ _id: oid(id) }) : null;
  if (!t) return null;
  const context = Object.entries((t.clientContext ?? {}) as Record<string, unknown>).filter(([, v]) => v !== "" && v !== undefined && v !== null).map(([key, v]) => {
    const watched = v as { url?: string; title?: string; t?: number; d?: number };
    return [key, typeof v === "object" ? [watched.url, watched.title, watched.d ? `${Math.round(watched.t ?? 0)} / ${Math.round(watched.d)} s` : ""].filter(Boolean).join(" · ") : (v as string | number | boolean)] as const;
  });
  return {
    id, ref: id.slice(-6).toUpperCase(), open: t.status === "open", at: t.createdAt.toISOString() as string, name: (t.userName ?? "") as string, number: (t.userId ?? null) as number | null, email: (t.email ?? "") as string, contact: (t.guestContact ?? "") as string,
    page: t.pageLabel as string, issue: t.issueLabel as string, from: (t.reportedFrom ?? "") as string, message: t.message as string, ip: (t.ip ?? "") as string, userAgent: (t.userAgent ?? "") as string, context, browser: lines(t.clientLog), server: lines(t.serverLog),
  };
};
export const setTicket = async (ctx: Ctx, id: string, resolve: boolean): Promise<Did> => {
  const me = await mustAdmin(ctx);
  // Only a real change is news: the button can be pressed twice.
  const changed = isId(id) ? await (await c("supporttickets")).findOneAndUpdate({ _id: oid(id), status: resolve ? { $ne: "resolved" } : "resolved" }, resolve ? { $set: { status: "resolved", resolvedAt: new Date(), updatedAt: new Date() } } : { $set: { status: "open", updatedAt: new Date() }, $unset: { resolvedAt: 1 } }, { projection: { sender: 1, issueLabel: 1 } }) : null;
  if (changed) {
    deskChanged();
    background("ticketUpdated", () => ticketUpdated(changed, resolve));
    background("adminDid", () => adminDid(me, resolve ? "ticket_resolved" : "ticket_reopened", { target: changed.issueLabel }));
  }
  return { note: resolve ? "ticketResolved" : "ticketReopened" };
};
export const deleteTicket = async (ctx: Ctx, id: string): Promise<Did> => {
  const me = await mustAdmin(ctx);
  const gone = isId(id) ? await (await c("supporttickets")).findOneAndDelete({ _id: oid(id) }) : null;
  if (gone) deskChanged();
  if (gone) background("adminDid", () => adminDid(me, "ticket_deleted", { target: gone.issueLabel }));
  return { redirect: "/admin/support?status=all&done=deleted" };
};

/** Groups of words that belong together, which search uses for every subject; and what was searched for in vain. */
export const searchWords = async (ctx: Ctx) => {
  await mustAdmin(ctx);
  const [groups, misses] = await Promise.all([c("searchideas").then((s) => s.find({}).sort({ _id: -1 }).limit(2000).toArray()), c("searchmisses").then((m) => m.find({}).sort({ count: -1, lastAt: -1 }).limit(100).toArray())]);
  return { groups: groups.map((g) => ({ id: String(g._id), words: g.words as string[] })), misses: misses.map((m) => ({ id: String(m._id), words: m.words as string, count: m.count as number, at: m.lastAt.toISOString() as string })) };
};
export const saveWords = async (ctx: Ctx, id: string, typed: string): Promise<Did> => {
  const me = await mustAdmin(ctx);
  const seen = new Set<string>();
  const words = typed.split(/[,،;؛\n]/).map((w) => w.replace(/\s+/g, " ").trim().slice(0, 60)).filter((w) => { const key = normalise(w); if (key.length < 2 || seen.has(key)) return false; seen.add(key); return true; }).slice(0, 30);
  if (words.length < 2) return no("wordsTwo");
  const groups = await c("searchideas");
  const at = new Date();
  if (id) { if (!isId(id) || !(await groups.updateOne({ _id: oid(id) }, { $set: { words, at } })).matchedCount) return no("wordsGone"); } else await groups.insertOne({ words, at });
  ideas.forget();
  // A word that now leads somewhere is no longer a gap.
  await (await c("searchmisses")).deleteMany({ words: { $in: [...seen] } });
  background("adminDid", () => adminDid(me, "words_saved", { target: words.join(", ") }));
  return { note: "saved" };
};
/** Adds the medical list, one press. A group is left out when one of the owner's own already begins with the same word, so a second press adds nothing. */
export const addMedicalWords = async (ctx: Ctx): Promise<Did> => {
  const me = await mustAdmin(ctx);
  const groups = await c("searchideas");
  const there = new Set((await groups.find({}, { projection: { words: 1 } }).limit(2000).toArray()).map((g) => normalise((g.words as string[])[0] ?? "")));
  const at = new Date();
  const fresh = groupsOf(MEDICAL).filter((words) => !there.has(normalise(words[0]!))).map((words) => ({ words, at }));
  // The page shows the newest first: written backwards, the list reads in its own order.
  if (fresh.length) await groups.insertMany(fresh.reverse());
  ideas.forget();
  background("adminDid", () => adminDid(me, "words_saved", { target: `medical (${fresh.length})` }));
  return { note: "saved" };
};
export const deleteWords = async (ctx: Ctx, id: string): Promise<Did> => {
  const me = await mustAdmin(ctx);
  const gone = isId(id) ? await (await c("searchideas")).findOneAndDelete({ _id: oid(id) }) : null;
  ideas.forget();
  if (gone) background("adminDid", () => adminDid(me, "words_deleted", { target: (gone.words as string[]).join(", ") }));
  return { note: "deleted" };
};
export const deleteMiss = async (ctx: Ctx, id: string): Promise<Did> => { await mustAdmin(ctx); if (isId(id)) await (await c("searchmisses")).deleteOne({ _id: oid(id) }); return { note: "deleted" }; };
