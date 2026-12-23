"use client";
import { useState } from "react";
import { Icon } from "./icon";

export function CopyId({ id, big, t }: { id: number; big?: boolean; t: { copy: string; copied: string } }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(String(id)); } catch { return getSelection()?.selectAllChildren(document.getElementById("user-id")!); }
    setDone(true);
    setTimeout(() => setDone(false), 2000);
  };
  return <><span id="user-id" className="idcode" style={big ? { fontSize: "1.375rem" } : undefined}>{id}</span><button type="button" className="btn btn-quiet btn-sm" onClick={() => void copy()}><Icon name="copy" size="sm" />{t.copy}</button><span className={done ? "copied is-on" : "copied"} role="status">{done ? t.copied : ""}</span></>;
}
