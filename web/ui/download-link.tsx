"use client";
import type { ReactNode } from "react";
import { start } from "./downloads";

/** Without scripts it is a normal download link. */
export function DownloadLink({ file, label, children }: { file: { id: string; name: string; size: number }; label: string; children: ReactNode }) {
  return <a className="btn btn-sm btn-quiet doc-get" href={`/documents/${file.id}/content`} download aria-label={label} onClick={(e) => { if (e.button || e.metaKey || e.ctrlKey) return; e.preventDefault(); start(file); }}>{children}</a>;
}
