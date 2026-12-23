/** The small call the open app makes now and then: the badge, and keeping the student signed in. */
import { unreadOf } from "./notify";
import { type Ctx, identify, renewed } from "./session";
import { readToken } from "./tokens";

export const pulse = async (ctx: Ctx) => {
  const me = await identify(ctx);
  if (!me) return null;
  return { unread: await unreadOf(me), token: renewed(me, readToken(ctx.token)) };
};
