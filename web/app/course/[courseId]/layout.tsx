import type { ReactNode } from "react";
import { first } from "@/server/page";
import { load } from "./load";
export default async function Layout({ params, children }: { params: Promise<{ courseId: string }>; children: ReactNode }) { await first(async () => load((await params).courseId)); return children; }
