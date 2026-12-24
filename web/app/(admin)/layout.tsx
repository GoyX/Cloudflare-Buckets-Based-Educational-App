import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { first, get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { Toast } from "@/ui/admin/act";
import { VideosPanel } from "@/ui/admin/videos-panel";

/** Decides only what an address answers first. Every page and every action below checks for itself. */
export default async function Layout({ children }: { children: ReactNode }) {
  await first(async () => { if (!(await get("adminDoor", (await headers()).get("x-ohs-path") ?? "/"))) notFound(); });
  return <>{children}<VideosPanel t={adminText((await words()).lang).newVideos} /><Toast /></>;
}
