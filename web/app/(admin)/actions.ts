"use server";
/** Everything an admin can change. Each function asks the core, which looks up in the database who it is and what they may do. */
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { Did } from "@/server/core/admin/common";
import type { CourseFields, Made, NewLecture } from "@/server/core/admin/courses";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { fill } from "@/text/fill";
import type { Outcome } from "@/ui/form";

const field = (form: FormData, name: string, max = 2000) => { const value = form.get(name); return typeof value === "string" ? value.slice(0, max) : ""; };
const ticked = (form: FormData, name: string) => form.get(name) !== null;
const tell = async (did: Did): Promise<Outcome> => {
  if (did.redirect) redirect(did.redirect);
  const t = adminText((await words()).lang).say;
  if (did.note) refresh();
  return { ...(did.problems?.length ? { errors: did.problems.map(([key, values]) => fill(t[key], values ?? {})) } : {}), ...(did.note ? { note: t[did.note] } : {}) };
};

export async function setStatus(_: Outcome, form: FormData) { return tell(await get("setStatus", field(form, "action") === "clear", field(form, "level", 20), field(form, "message"))); }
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
export async function changeSettings(_: Outcome, form: FormData) {
  return tell(await get("changeSettings", { signupsOpen: ticked(form, "signupsOpen"), oneDeviceLimit: ticked(form, "oneDeviceLimit"), supportTelegramUrl: field(form, "supportTelegramUrl", 300), fileTypes: form.getAll("fileTypes").map(String), maxUploadMb: field(form, "maxUploadMb", 10), loginMaxFailures: field(form, "loginMaxFailures", 10), loginLockMinutes: field(form, "loginLockMinutes", 10) }));
}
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
