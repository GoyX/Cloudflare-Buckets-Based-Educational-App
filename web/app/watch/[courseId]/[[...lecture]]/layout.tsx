import type { ReactNode } from "react";
import { first } from "@/server/page";
import { type Props, read } from "./load";
export default async function Layout({ params, children }: Props & { children: ReactNode }) { await first(() => read(params)); return children; }
