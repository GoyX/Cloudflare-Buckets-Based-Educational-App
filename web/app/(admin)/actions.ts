"use server";
/** Everything an admin can change. Each function asks the core, which looks up in the database who it is and what they may do. */
import { RULE_LIMITS } from "@/encoder/rules";
import { LOOK } from "@/mark/look";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { Did } from "@/server/core/admin/common";
import type { CourseFields, Made, NewLecture } from "@/server/core/admin/courses";
import { FEATURES } from "@/server/core/features";
import type { NewsAction } from "@/server/core/news";
import type { saveSlides as saveSlidesCore } from "@/server/core/slides";
import type { saveSplash as saveSplashCore } from "@/server/core/splash";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { PARTS } from "@/text/parts-of-day";
import type { Outcome } from "@/ui/form";

const field = (form: FormData, name: string, max = 2000) => { const value = form.get(name); return typeof value === "string" ? value.slice(0, max) : ""; };
const ticked = (form: FormData, name: string) => form.get(name) !== null;
const tell = async (did: Did): Promise<Outcome> => {
  if (did.redirect) redirect(did.redirect);
  const t = adminText((await words()).lang).say;
  if (did.note) refresh();
  return { ...(did.problems?.length ? { errors: did.problems.map(([key, values]) => fill(t[key], values ?? {})) } : {}), ...(did.note ? { note: t[did.note] } : {}) };
};

export async function setStatus(_: Outcome, form: FormData) { return tell(await get("setStatus", field(form, "action") === "clear", field(form, "level", 20), field(form, "message"), ticked(form, "notify"))); }
export async function answerPayment(_: Outcome, form: FormData) { return tell(await get("answerPayment", field(form, "id", 40), field(form, "answer", 10) === "yes")); }

export async function setCourse(_: Outcome, form: FormData) { return tell(await get("setCourse", field(form, "number", 12), field(form, "courseId", 40), field(form, "action", 10) === "add")); }
export async function setExempt(_: Outcome, form: FormData) { return tell(await get("setExempt", field(form, "number", 12), field(form, "exempt", 5) === "yes")); }
export async function endSession(_: Outcome, form: FormData) { return tell(await get("endSession", field(form, "number", 12), field(form, "session", 100))); }
export async function stopStudent(_: Outcome, form: FormData) { return tell(await get("stopStudent", field(form, "number", 12), field(form, "password", 200))); }
export async function reviveStudent(_: Outcome, form: FormData) { return tell(await get("reviveStudent", field(form, "number", 12))); }
export async function eraseStudent(_: Outcome, form: FormData) { return tell(await get("eraseStudent", field(form, "number", 12), field(form, "password", 200))); }

export async function addAdmin(_: Outcome, form: FormData) { return tell(await get("addAdmin", field(form, "userId", 12))); }
export async function removeAdmin(_: Outcome, form: FormData) { return tell(await get("removeAdmin", field(form, "number", 12), field(form, "password", 200))); }
export async function block(_: Outcome, form: FormData) { return tell(await get("block", field(form, "type", 10), field(form, "value", 200), field(form, "reason", 400))); }
export async function unblock(_: Outcome, form: FormData) { return tell(await get("unblock", field(form, "id", 40))); }
/** Each section of the settings has its own form; only what that one holds is sent. */
export async function changeSettings(_: Outcome, form: FormData) {
  const part = field(form, "part", 10);
  return tell(await get("changeSettings", {
    ...(part === "access" ? { signupsOpen: ticked(form, "signupsOpen"), oneDeviceLimit: ticked(form, "oneDeviceLimit"), loginMaxFailures: field(form, "loginMaxFailures", 10), loginLockMinutes: field(form, "loginLockMinutes", 10) } : {}),
    ...(part === "support" ? { supportTelegramUrl: field(form, "supportTelegramUrl", 300) } : {}),
    ...(part === "files" ? { fileTypes: form.getAll("fileTypes").map(String), maxUploadMb: field(form, "maxUploadMb", 10) } : {}),
    ...(part === "look" ? { coversOn: ticked(form, "coversOn"), creditText: field(form, "creditText", 200), creditUrl: field(form, "creditUrl", 300) } : {}),
  }));
}
/** Only what the form shows is sent; what is not ticked is off. */
export async function changeFeatures(_: Outcome, form: FormData) { return tell(await get("changeFeatures", Object.fromEntries(FEATURES.map((name) => [name, ticked(form, name)])))); }
export async function iconUpload(sizes: number[]): Promise<Outcome & { name?: string; files?: Place[] }> { const { files, name, ...did } = await get("iconUpload", sizes); return files ? { files, name } : tell(did); }
export async function setIcon(name: string) { return tell(await get("setIcon", String(name))); }
export async function slideUpload(type: string, size: number, still: { type: string; size: number } | null): Promise<Outcome & { files?: (Place & { name: string })[] }> { const { files, ...did } = await get("slideUpload", String(type), size, still); return files ? { files } : tell(did); }
export async function saveSlides(wanted: Parameters<typeof saveSlidesCore>[1]) { return tell(await get("saveSlides", wanted)); }
export async function splashUpload(type: string, size: number): Promise<Outcome & { file?: Place & { name: string } }> { const { file, ...did } = await get("splashUpload", String(type), size); return file ? { file } : tell(did); }
export async function saveSplash(wanted: Parameters<typeof saveSplashCore>[1]) { return tell(await get("saveSplash", wanted)); }
export async function changePrivacy(_: Outcome, form: FormData) { return tell(await get("changePrivacy", { ar: field(form, "privacyAr", 25_000), en: field(form, "privacyEn", 25_000) })); }
/** Every control of the form by its name; what is allowed is decided by the core. */
export async function changeMark(_: Outcome, form: FormData) { return tell(await get("changeMark", { ...Object.fromEntries(Object.keys(LOOK).map((name) => [name, field(form, name, 200)])), on: ticked(form, "on"), guard: ticked(form, "guard"), uneven: ticked(form, "uneven") })); }
export async function changeVideo(_: Outcome, form: FormData) { return tell(await get("changeVideo", { ...Object.fromEntries([...Object.keys(RULE_LIMITS), "maxHeight", "over"].map((name) => [name, field(form, name, 20)])), ...Object.fromEntries((["original", "q480", "q720", "q1080"] as const).map((name) => [name, ticked(form, name)])) })); }
type Place = { url: string; headers: Record<string, string> };
/** The browser makes the pictures and sends them to the storage; what it says about them is checked again before it counts. */
export async function coverUpload(id: string, type: string, sizes: number[]): Promise<Outcome & { name?: string; pass?: string; files?: Place[] }> { const { files, name, pass, ...did } = await get("coverUpload", String(id), String(type), sizes); return files ? { files, name, pass } : tell(did); }
export async function setCover(id: string, name: string, pass: string) { return tell(await get("setCover", String(id), String(name), String(pass))); }
export async function newsUpload(type: string, size: number, still: { type: string; size: number } | null): Promise<Outcome & { files?: (Place & { name: string })[] }> { const { files, ...did } = await get("newsUpload", String(type), size, still); return files ? { files } : tell(did); }
/** `key`: which announcement; empty for a new one. */
export async function saveNews(action: NewsAction, key: string, wanted: Record<string, unknown>) { return tell(await get("saveNews", String(action), String(key), wanted)); }
export async function saveGreetings(_: Outcome, form: FormData) { return tell(await get("saveGreetings", Object.fromEntries((["ar", "en"] as const).flatMap((lang) => PARTS.map((part) => [`${lang}-${part}`, field(form, `${lang}-${part}`, 4000).replace(/\r\n?/g, "\n")]))))); }
export async function mailAgain(_: Outcome, form: FormData) { return tell(await get("mailAgain", field(form, "id", 40))); }
export async function importMails(_: Outcome) { return tell(await get("importMails")); }
export async function saveCampaign(id: string, design: unknown, audience: unknown): Promise<Outcome & { id?: string }> { const { id: made, ...did } = await get("saveCampaign", String(id), design, audience); return made ? { id: made } : tell(did); }
export async function testCampaign(design: unknown): Promise<Outcome> { return tell(await get("testCampaign", design)); }
export async function startCampaign(id: string): Promise<Outcome> { return tell(await get("startCampaign", String(id))); }
export async function steerCampaign(_: Outcome, form: FormData) { return tell(await get("steerCampaign", field(form, "id", 40), field(form, "action", 10))); }
export async function copyCampaign(_: Outcome, form: FormData) { return tell(await get("copyCampaign", field(form, "id", 40))); }
export async function deleteCampaign(_: Outcome, form: FormData) { return tell(await get("deleteCampaign", field(form, "id", 40))); }
export async function setMailPace(_: Outcome, form: FormData) { return tell(await get("setMailPace", field(form, "perDay", 10))); }
export async function countAudience(audience: unknown) { return get("countAudience", audience); }
export async function findPeople(typed: string) { return (await get("findStudents", String(typed).slice(0, 80))).flatMap((p) => (p.number === null ? [] : [{ number: p.number, name: p.name, email: p.email }])); }
export async function mailUpload(type: string, size: number): Promise<Outcome & { file?: Place & { name: string } }> { const { file, ...did } = await get("mailUpload", String(type), size); return file ? { file } : tell(did); }
export async function verifyStudent(_: Outcome, form: FormData) { return tell(await get("verifyStudent", field(form, "number", 12))); }
export async function makeResetLink(_: Outcome, form: FormData): Promise<Outcome> { const { link, ...did } = await get("makeResetLink", field(form, "number", 12), field(form, "password", 200)); return link ? { step: link } : tell(did); }
export async function twoStepOn(_: Outcome, form: FormData): Promise<Outcome> {
  const { codes, ...did } = await get("twoStepOn", field(form, "setup", 500), field(form, "code", 20));
  return codes ? { step: codes.join("\n") } : tell(did);
}
export async function twoStepOff(_: Outcome, form: FormData) { return tell(await get("twoStepOff", field(form, "password", 200))); }

export async function setTicket(_: Outcome, form: FormData) { return tell(await get("setTicket", field(form, "id", 40), field(form, "action", 10) === "resolve")); }
export async function deleteTicket(_: Outcome, form: FormData) { return tell(await get("deleteTicket", field(form, "id", 40))); }
export async function saveWords(_: Outcome, form: FormData) { return tell(await get("saveWords", field(form, "id", 40), field(form, "words", 2500))); }
export async function addMedicalWords(_: Outcome) { return tell(await get("addMedicalWords")); }
export async function deleteWords(_: Outcome, form: FormData) { return tell(await get("deleteWords", field(form, "id", 40))); }
export async function deleteMiss(_: Outcome, form: FormData) { return tell(await get("deleteMiss", field(form, "id", 40))); }

type Making = Outcome & { made?: Made };
/** The course page and the page for a new course send plain values, because their lectures carry an uploaded video. */
export async function createCourse(input: CourseFields & { chapters: { title: string; lectures: NewLecture[] }[] }): Promise<Making> { const { made, ...did } = await get("createCourse", input); return { ...(await tell(did)), made }; }
export async function addChapter(id: string, title: string): Promise<Making> { const { made, ...did } = await get("addChapter", id, String(title)); return { ...(await tell(did)), made }; }
export async function addLecture(id: string, chapterId: string, input: NewLecture): Promise<Making> { const { made, ...did } = await get("addLecture", id, chapterId, input); return { ...(await tell(did)), made }; }
export async function editCourse(_: Outcome, form: FormData) { return tell(await get("editCourse", field(form, "id", 40), { title: field(form, "title", 400), description: field(form, "description", 4000), lang: field(form, "lang", 100), hours: field(form, "hours", 20), price: field(form, "price", 20), learn: form.getAll("learnPoint").map(String) })); }
export async function renamePart(_: Outcome, form: FormData) { return tell(await get("renamePart", field(form, "id", 40), field(form, "chapterId", 40), field(form, "lectureId", 40), field(form, "title", 400))); }
export async function deleteLecture(_: Outcome, form: FormData) { return tell(await get("deleteLecture", field(form, "id", 40), field(form, "chapterId", 40), field(form, "lectureId", 40))); }
export async function deleteCourse(_: Outcome, form: FormData) { return tell(await get("deleteCourse", field(form, "id", 40), field(form, "password", 200))); }
