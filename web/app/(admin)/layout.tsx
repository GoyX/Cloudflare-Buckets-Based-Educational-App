import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { first, get } from "@/server/page";
import { Toast } from "@/ui/admin/act";

/** Decides only what an address answers first. Every page and every action below checks for itself. */
export default async function Layout({ children }: { children: ReactNode }) {
  await first(async () => { if (!(await get("adminDoor", (await headers()).get("x-ohs-path") ?? "/"))) notFound(); });
  return <>{children}<Toast /></>;
}
