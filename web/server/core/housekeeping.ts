/** Small repeated work: the nightly copy, telling students about new files, and forgetting what is no longer needed. Safe to run twice or on several servers. */
import { cleanFiles } from "./admin/files";
import { cleanVideos } from "./admin/videos";
import { backup } from "./backup";
import { c } from "./db";
import { env } from "./env";
import { forget, turn } from "./limits";
import { log } from "./log";
import { checkMails } from "./mail-watch";
import { sendCampaigns } from "./campaigns";
import { cleanNews } from "./news";
import { cleanIcons } from "./site";
import { cleanSlides } from "./slides";
import { cleanSplash } from "./splash";
import { announceFiles } from "./notify";

const HOUR = 3_600_000;
const TICKET_DAYS = 180;
/** Answers true when something is still waiting and it should be called again soon. */
export const housekeeping = async () => {
  // Once a day, and before anything is deleted. One that failed is tried again at the next round, and nothing is deleted until it worked.
  let safe = true;
  if (env().backups && await turn("backup", 23.5 * HOUR)) await backup().catch(async (err) => { safe = false; log.error("backup.failed", { err }); await forget("backup", "all"); });
  if (safe && await turn("clean", HOUR - 5 * 60_000)) {
    // Closed support tickets hold device details and addresses, so they do not stay for ever. Open ones do.
    await (await c("supporttickets")).deleteMany({ status: "resolved", resolvedAt: { $lt: new Date(Date.now() - TICKET_DAYS * 24 * HOUR) } });
    // Unfinished uploads and files without a place.
    await cleanNews().catch((err) => log.warn("news.clean_failed", { err }));
    await cleanIcons().catch((err) => log.warn("icon.clean_failed", { err }));
    await cleanSlides().catch((err) => log.warn("slides.clean_failed", { err }));
    await cleanSplash().catch((err) => log.warn("splash.clean_failed", { err }));
    await cleanFiles().catch((err) => log.warn("files.clean_failed", { err }));
  }
  // Mail that is on its way, and the next few of a message to many. Both ask for their own next round.
  await checkMails().catch((err) => log.warn("mail.check_failed", { err }));
  await sendCampaigns().catch((err) => log.warn("mail.campaign_failed", { err }));
  // Like every deletion, only after a day's copy that worked.
  const more = safe && await cleanVideos().catch((err) => { log.warn("videos.clean_failed", { err }); return false; });
  return (await announceFiles()) || more;
};
