import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { get } from "@/server/page";
export const load = cache(async (id: string) => {
  await get("mustBeSignedIn");
  const found = (await get("payment", id)) ?? notFound();
  return "redirect" in found ? redirect(found.redirect!) : found;
});
