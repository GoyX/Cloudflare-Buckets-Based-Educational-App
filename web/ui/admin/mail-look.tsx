"use client";
/** The message as its reader sees it, drawn by the code that also writes the mail. Nothing in it can run or be followed. */
import { type Design, draw } from "@/server/core/mail-design";

export type Foot = Record<"ar" | "en", { reason: string; leave: string }>;
export function MailLook({ design, foot, name, title }: { design: Design; foot: Foot; name: string; title: string }) {
  return <iframe className="mail-look" sandbox="" title={title} srcDoc={draw(design, { base: "", name, leaveUrl: "#", ...foot[design.lang] }).html} />;
}
