/** The small call the open app makes now and then: the badge, and keeping the student signed in. */
import { unreadChats } from "./chat";
import { unseenNews } from "./news";
import { unreadOf } from "./notify";
import { type Ctx, identify, renewed } from "./session";
import { readToken } from "./tokens";

export const pulse = async (ctx: Ctx) => {
  const me = await identify(ctx);
  if (!me) return null;
  const [unread, news, chats] = await Promise.all([unreadOf(me), unseenNews(me), unreadChats(me).catch(() => 0)]);
  return { unread, news, chats, token: renewed(me, readToken(ctx.token)) };
};
