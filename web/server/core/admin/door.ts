/**
 * What an admin address answers with when it is opened directly: who may not see it is turned away, and "false" means
 * there is nothing there. It only decides the first bytes; each page asks for its own data and checks again.
 */
import { c, isId, oid } from "../db";
import { type Ctx, mustAdmin, mustSuper } from "../session";
import { chatPage } from "../chat";
import { newsOne } from "../news";
import { byNumber } from "./common";

export const adminDoor = async (ctx: Ctx, path: string): Promise<boolean> => {
  if (/^\/admin\/(admins|settings|slides|greetings|news|mail|security|diagnostics)(\/|$)/.test(path)) {
    await mustSuper(ctx);
    if (path.startsWith("/admin/news/")) return !!(await newsOne(ctx, path.split("/")[3] ?? ""));
    const [, , , , campaign] = path.split("/");
    return !path.startsWith("/admin/mail/write/") || campaign === "new" || (isId(campaign) && !!(await (await c("mailcampaigns")).findOne({ _id: oid(campaign) }, { projection: { _id: 1 } })));
  }
  await mustAdmin(ctx);
  const [, area = "", section = "", kind = "", id = "", , lecture] = path.split("/");
  if (area === "manage") return isId(section) && !!(await (await c("courses")).findOne({ _id: oid(section) }, { projection: { _id: 1 } }));
  if (section === "manage" && kind) return !!(await byNumber(kind));
  if (section === "chat" && kind) return !id && !!(await chatPage(ctx, kind));
  if (section === "support" && kind) return isId(kind) && !!(await (await c("supporttickets")).findOne({ _id: oid(kind) }, { projection: { _id: 1 } }));
  if (section === "analytics" && kind === "users" && id) return !!(await byNumber(id));
  if (section === "analytics" && kind === "courses" && id) return isId(id) && (!lecture || isId(lecture)) && !!(await (await c("courses")).findOne({ _id: oid(id), ...(lecture ? { "chapters.videos._id": oid(lecture) } : {}) }, { projection: { _id: 1 } }));
  return true;
};
