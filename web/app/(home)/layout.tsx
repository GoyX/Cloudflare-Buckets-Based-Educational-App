import type { ReactNode } from "react";
import { first } from "@/server/page";
import { load } from "./load";
export default async function Layout({ children }: { children: ReactNode }) { await first(load); return children; }
