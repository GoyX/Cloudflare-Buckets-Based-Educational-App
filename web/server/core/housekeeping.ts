/** Small repeated work: the nightly copy, telling students about new files, and forgetting what is no longer needed. Safe to run twice or on several servers. */
import { cleanFiles } from "./admin/files";
import { backup } from "./backup";
import { c } from "./db";
import { env } from "./env";
import { forget, throttle } from "./limits";
import { log } from "./log";
import { announceFiles } from "./notify";

const TICKET_DAYS = 180;
/** Answers true when something is still waiting and it should be called again soon. */
export const housekeeping = async () => {
  // Closed support tickets hold device details and addresses, so they do not stay for ever. Open ones do.
  await (await c("supporttickets")).deleteMany({ status: "resolved", resolvedAt: { $lt: new Date(Date.now() - TICKET_DAYS * 86_400_000) } });
  // Unfinished uploads and files without a place: once an hour is enough, however many servers there are.
  if (!(await throttle("clean-files", "all", 1, 55 * 60_000))) await cleanFiles().catch((err) => log.warn("files.clean_failed", { err }));
  // Once a day. One that failed is tried again at the next round.
  if (env().backups && !(await throttle("backup", "all", 1, 23.5 * 3_600_000))) await backup().catch(async (err) => { log.error("backup.failed", { err }); await forget("backup", "all"); });
  return announceFiles();
};
