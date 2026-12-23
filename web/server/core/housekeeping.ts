/** Small repeated work: telling students about new files, and forgetting what is no longer needed. Safe to run twice or on several servers. */
import { c } from "./db";
import { announceFiles } from "./notify";

const TICKET_DAYS = 180;
/** Answers true when something is still waiting and it should be called again soon. */
export const housekeeping = async () => {
  // Closed support tickets hold device details and addresses, so they do not stay for ever. Open ones do.
  await (await c("supporttickets")).deleteMany({ status: "resolved", resolvedAt: { $lt: new Date(Date.now() - TICKET_DAYS * 86_400_000) } });
  return announceFiles();
};
