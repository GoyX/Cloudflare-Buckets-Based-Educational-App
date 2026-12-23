import { notFound } from "next/navigation";
import { cache } from "react";
import { get } from "@/server/page";
/** Asked once per visit, whoever needs it: the layout, the title and the page. */
export const load = cache(async (id: string) => (await get("course", id)) ?? notFound());
