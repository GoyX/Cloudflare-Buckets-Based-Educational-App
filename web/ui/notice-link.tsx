"use client";
import type { ReactNode } from "react";
import { openNotice } from "@/app/actions";
import { working } from "./working";

/** Opening one marks it as read, so it is never fetched in advance. Without the script, or in a new tab, the address does the same. */
export const NoticeLink = ({ id, className, children }: { id: string; className: string; children: ReactNode }) => (
  <a className={className} href={`/notifications/${id}/open`} data-stays="" onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); void working.during(openNotice(id)).catch(() => {}); }}>{children}</a>
);
