/** Cloudflare Turnstile. Programs signed up with strangers' addresses, and the mails those people never asked for ruined the app's name with Google. */
import { env } from "./env";
import { log } from "./log";

export const isHuman = async (answer: string | undefined, ip: string): Promise<boolean> => {
  const { siteKey, secret, url } = env().turnstile;
  if (!siteKey || !secret) return true;
  if (!answer || answer.length > 2048) return false;
  try {
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ secret, response: answer, remoteip: ip || undefined }), signal: AbortSignal.timeout(8000) });
    const said = (await response.json()) as { success?: boolean; "error-codes"?: string[] };
    if (said.success) return true;
    const ours = said["error-codes"]?.some((code) => /secret|internal/.test(code));
    log.warn("human.refused", { codes: said["error-codes"]?.join(",") });
    return !!ours; // a mistake of ours, or of theirs, must not close the door to students
  } catch (err) {
    log.warn("human.unreachable", { err });
    return true;
  }
};
