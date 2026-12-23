import type { ReactNode } from "react";
import { first, get } from "@/server/page";
export default async function Layout({ children }: { children: ReactNode }) { await first(() => get("mustBeSignedIn")); return children; }
