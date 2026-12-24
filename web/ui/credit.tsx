"use client";
import { usePathname } from "next/navigation";
import { type Splash, creditHtml, creditOn } from "@/splash/look";

/** The words or picture of the splash screen at the end of the pages a super admin chose for it. */
export function Credit({ look }: { look: Splash }) {
  const html = creditOn(look, usePathname()) && creditHtml(look);
  return html ? <div className="credit page-credit wrap" data-side={look.side} dangerouslySetInnerHTML={{ __html: html }} /> : null;
}
