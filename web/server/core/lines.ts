/**
 * What the two hosts do with an open connection: `enter` decides who may have one, `greet` tells them how things stand,
 * `heard` takes what the app says over it, `left` and `sweep` notice that somebody is gone. Every call that shows or changes
 * something asks the database who this is, exactly like a request does.
 */
import { flooded } from "../http/security";
import { chatCall, presence, typing } from "./chat";
import { isId, oid } from "./db";
import { ENDED, type Who, type Wire, isHere, tellWire, wires } from "./live";
import { background, log } from "./log";
import { type Ctx, identify, identifyWire, renewed } from "./session";
import { standing } from "./shell";
import { readToken } from "./tokens";

/** The app says "ping" this often while it is open; the host answers "pong" by itself. */
export const PING_MS = 30_000;
const GONE_MS = 80_000;
/** Changing page or reloading must not look like going away and coming back. */
const BLINK_MS = 3000;
const PER_PERSON = 12;
export const MAX_BYTES = 64 * 1024;

export const enter = async (ctx: Ctx): Promise<{ who: Who; token?: string } | null> => {
  const claims = readToken(ctx.token);
  const me = claims && (await identify(ctx));
  if (!me) return null;
  return { who: { id: me.id, sid: me.sessionId, ip: ctx.ip, until: claims.exp * 1000, admin: me.admin, superAdmin: me.superAdmin, on: false, with: "" }, token: renewed(me, claims) };
};
/** After the connection counts as open, so that nothing that happens meanwhile is missed. */
export const greet = async (wire: Wire) => {
  const all = wires((who) => who.id === wire.who.id);
  if (all.length > PER_PERSON) all.sort((a, b) => b.silent() - a.silent()).slice(0, all.length - PER_PERSON).forEach((old) => { if (old !== wire) old.close(ENDED.again); });
  const me = await identifyWire(wire.who);
  if (!me) return wire.close(ENDED.out);
  const { unread, news, chats, desk } = await standing(me);
  tellWire(wire, { t: "pulse", count: unread, news, ...(me.admin ? { chats, desk } : {}) });
};

/** Told a moment later, and only if it is still so. */
const known = new Map<string, boolean>();
const noticed = (who: Who) => {
  if (!who.admin) return;
  const tellIt = () => background("presence", async () => {
    const now = isHere(who.id);
    if (known.get(who.id) === now) return;
    if (known.size > 1000) known.clear();
    known.set(who.id, now);
    await presence({ _id: oid(who.id), id: who.id, superAdmin: who.superAdmin });
  });
  if (isHere(who.id)) tellIt(); else setTimeout(tellIt, BLINK_MS);
};
export const heard = async (wire: Wire, raw: unknown) => {
  if (typeof raw !== "string" || raw.length > MAX_BYTES) return;
  const { who } = wire;
  let said: Record<string, unknown>;
  try { said = JSON.parse(raw); } catch { return; }
  if (!said || typeof said !== "object") return;
  const n = Number.isSafeInteger(said.n) ? (said.n as number) : null;
  if (flooded("wire", who.sid, 400)) { if (n !== null) tellWire(wire, { t: "answer", n, status: 429, body: {} }); return; }
  try {
    if (said.t === "here") {
      wire.who = { ...who, on: said.on === true, with: who.admin && isId(said.with) ? said.with : "" };
      wire.keep();
      return noticed(wire.who);
    }
    if (!who.admin) return;
    const me = await identifyWire(who);
    if (!me) return wire.close(ENDED.out);
    if (said.t === "typing" && isId(said.with)) return await typing(me, said.with);
    if (said.t === "chat" && n !== null) {
      const answer = await chatCall(me, String(said.verb), (said.body && typeof said.body === "object" ? said.body : {}) as Record<string, unknown>);
      tellWire(wire, { t: "answer", n, ...answer });
    }
  } catch (err) {
    log.error("live.failed", { err });
    if (n !== null) tellWire(wire, { t: "answer", n, status: 503, body: {} });
  }
};
export const left = (who: Who) => noticed(who);
/** A phone that lost its network says nothing when it goes. */
export const sweep = () => { for (const wire of wires()) if (wire.silent() > GONE_MS || wire.who.until < Date.now()) { wire.close(wire.who.until < Date.now() ? ENDED.out : ENDED.again); left(wire.who); } };
