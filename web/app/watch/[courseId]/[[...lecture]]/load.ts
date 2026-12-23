import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { get } from "@/server/page";

export type Props = { params: Promise<{ courseId: string; lecture?: string[] }> };
const load = cache(async (course: string, lecture?: string) => {
  const found = (await get("lecture", course, lecture)) ?? notFound();
  return "redirect" in found ? redirect(found.redirect!) : found;
});
export const read = async (params: Props["params"]) => { const { courseId, lecture = [] } = await params; return lecture.length > 1 ? notFound() : load(courseId, lecture[0]); };
