/** What the frame around every page shows: the number on the bell, unread chats, what waits for the team, and news not closed yet. */
import { unreadChats } from "./chat";
import { c } from "./db";
import { tell } from "./live";
import { background } from "./log";
import { unseenNews } from "./news";
import { unreadOf } from "./notify";
import { type Ctx, type Me, identify, renewed } from "./session";
import { readToken } from "./tokens";

/** Payments to check and open messages to support. */
const waiting = async () => (await Promise.all([c("paymentrequests").then((p) => p.countDocuments({ status: "waiting" }, { limit: 100 })), c("supporttickets").then((t) => t.countDocuments({ status: "open" }, { limit: 100 }))])).reduce((a, b) => a + b, 0);
export const standing = async (me: Me) => {
  const [unread, news, chats, desk] = await Promise.all([unreadOf(me), unseenNews(me), unreadChats(me).catch(() => 0), me.admin ? waiting().catch(() => 0) : 0]);
  return { unread, news, chats, desk };
};
/** Asked once by an app that cannot hold a connection open. It also keeps the student signed in. */
export const pulse = async (ctx: Ctx) => {
  const me = await identify(ctx);
  return me && { ...(await standing(me)), token: renewed(me, readToken(ctx.token)) };
};
/** A payment or a message to support came in, or was dealt with: every admin sees the new number. */
export const deskChanged = () => background("desk", async () => tell((who) => who.admin, { t: "pulse", desk: await waiting(), about: "desk" }));
