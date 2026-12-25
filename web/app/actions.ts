"use server";
/** Everything a visitor or student can change from a page. Each function asks the core, which checks who it is. */
import { redirect } from "next/navigation";
import { ask } from "@/server/ask";
import type { Told } from "@/server/core/account";
import { context, dropSession, get, keepLanguage, keepSession, keepTheme, words } from "@/server/page";
import { fill } from "@/text/fill";
import type { Outcome } from "@/ui/form";

const field = (form: FormData, name: string, max = 2000) => { const value = form.get(name); return typeof value === "string" ? value.slice(0, max) : undefined; };
const pick = (form: FormData, ...names: string[]) => Object.fromEntries(names.map((n) => [n, field(form, n)]));
const tell = async (told: Told, values?: Record<string, string | undefined>): Promise<Outcome> => {
  const { t } = await words();
  const say = (key: keyof typeof t.say) => fill(t.say[key], { minutes: told.minutes ?? 1 });
  const errors = [...(told.problem ? [told.problem] : []), ...(told.problems ?? [])].map(say);
  return { ...(errors.length ? { errors } : {}), ...(told.note ? { note: say(told.note) } : {}), ...(values ? { values: Object.fromEntries(Object.entries(values).filter((e): e is [string, string] => !!e[1])) } : {}) };
};
/** Only a page of this site, never another address someone put into a link. */
const safeNext = (value: string | undefined) => (value && /^\/(watch|course|payment|notifications|profile|support)(\/[A-Za-z0-9/_-]*)?$/.test(value) ? value : "/");

export async function login(_: Outcome, form: FormData): Promise<Outcome> {
  const ctx = await context();
  const next = safeNext(field(form, "next"));
  const half = field(form, "half");
  if (half) {
    const answer = await get("loginCode", half, field(form, "code", 40) ?? "");
    if (!answer.token || !answer.device) return { ...(await tell(answer, { half, next })), step: answer.startOver ? undefined : "code" };
    await keepSession(answer.token, answer.device);
    redirect(next);
  }
  const fields = pick(form, "email", "password");
  const answer = await ask("login", ctx, fields);
  if (!("value" in answer)) return tell({ problem: "unavailable" }, { email: fields.email });
  if (answer.value.half) return { step: "code", values: { half: answer.value.half, next } };
  if (!answer.value.token || !answer.value.device) return tell(answer.value, { email: fields.email });
  await keepSession(answer.value.token, answer.value.device);
  redirect(next);
}
export async function signup(_: Outcome, form: FormData): Promise<Outcome> {
  const fields = pick(form, "userName", "email", "password");
  const answer = await ask("signup", await context(), { ...fields, human: field(form, "human", 2100) });
  return tell("value" in answer ? answer.value : { problem: "unavailable" }, { userName: fields.userName, email: fields.email });
}
export async function verifyAgain(_: Outcome, form: FormData): Promise<Outcome> {
  const answer = await ask("verifyAgain", await context(), field(form, "id") ?? "");
  return tell("value" in answer ? answer.value : { problem: "unavailable" });
}
export async function forgot(_: Outcome, form: FormData): Promise<Outcome> {
  const fields = pick(form, "email");
  const answer = await ask("forgot", await context(), { ...fields, human: field(form, "human", 2100) });
  return tell("value" in answer ? answer.value : { problem: "unavailable" }, fields);
}
export async function resetPassword(_: Outcome, form: FormData): Promise<Outcome> {
  const answer = await ask("reset", await context(), field(form, "address") ?? "", field(form, "token") ?? "", pick(form, "password"));
  return tell("value" in answer ? answer.value : { problem: "unavailable" });
}
export async function changePassword(_: Outcome, form: FormData): Promise<Outcome> { return tell(await get("changePassword", pick(form, "oldPassword", "newPassword", "password"))); }
export async function logout() {
  const answer = await ask("logout", await context());
  if (!("value" in answer) && "failed" in answer) redirect("/profile?failed=logout"); // still signed in: say so rather than pretend
  await dropSession();
  redirect("/login");
}
export async function language(form: FormData) {
  const lang = field(form, "lang") === "en" ? "en" : "ar";
  await keepLanguage(lang);
  await ask("setLanguage", await context(), lang);
  redirect("/profile?tab=settings");
}
export async function theme(form: FormData) { const wanted = field(form, "theme", 10); await keepTheme(wanted === "light" || wanted === "dark" ? wanted : "device"); redirect("/profile?tab=settings"); }
/** From the link at the foot of a message to many. It works without signing in. */
export async function mailChoice(form: FormData) { const [id, key] = [field(form, "id", 24) ?? "", field(form, "key", 43) ?? ""]; await get("setMailChoice", id, key, field(form, "off", 5) === "yes"); redirect(`/unsubscribe/${encodeURIComponent(id)}/${encodeURIComponent(key)}`); }
/** Marks it as read and goes where it leads. */
export async function openNotice(id: string) { redirect(await get("openNotification", String(id))); }
export async function readAll() { await get("readAll"); redirect("/notifications"); }
export async function iHavePaid(form: FormData) { redirect((await get("requestActivation", field(form, "course", 40) ?? "")).redirect); }
export async function savePush(_: Outcome, form: FormData): Promise<Outcome> {
  const hour = (name: string) => { const v = field(form, name, 2); return v ? Number(v) : null; };
  const on = form.getAll("on").map(String);
  await get("savePreferences", { off: ["files", "lecture", "status", "support", "payment"].filter((k) => !on.includes(k)), from: hour("from"), to: hour("to") });
  return { note: (await words()).t.push.saved };
}
export async function report(_: Outcome, form: FormData): Promise<Outcome> {
  const fields = { ...pick(form, "page", "issue", "message", "guestName", "guestContact", "from"), diag: field(form, "diag", 80_000) };
  const answer = await ask("report", await context(), fields);
  const told = "value" in answer ? answer.value : { problem: "unavailable" as const, ref: undefined };
  if (told.ref) redirect(`/support?sent=${told.ref}#report`);
  const { diag, ...values } = fields;
  return tell(told, values);
}
/** Answers the code whose places are now in the account, so that the browser can put them away. */
export async function importProgress(found: Record<string, Record<string, { t?: number; d?: number; done?: boolean; u?: number }>>) { const answer = await ask("importProgress", await context(), found); return "value" in answer ? (answer.value?.key ?? null) : null; }
