"use client";
import { useEffect, useState } from "react";
import type { Text } from "@/text";
import { Icon } from "./icon";
import { store } from "./store";

interface InstallEvent extends Event { prompt(): Promise<unknown> }
let offered: InstallEvent | null = null;
if (typeof window !== "undefined") addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); offered = e as InstallEvent; dispatchEvent(new Event("ohs:install")); });
const KEY = "ohs:v1:dismissed:install-tip";

/** How to put the app on the home screen, until it is there or the student has closed this. */
export function InstallTip({ t }: { t: Text["install"] }) {
  const [kind, setKind] = useState<"ios" | "ask" | "menu" | null>(null);
  useEffect(() => {
    const look = () => {
      const standalone = matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
      if (standalone || store.get(KEY) || (!offered && !matchMedia("(pointer: coarse)").matches)) return setKind(null);
      setKind(offered ? "ask" : /iP(ad|hone|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) ? "ios" : "menu");
    };
    look();
    addEventListener("ohs:install", look);
    addEventListener("appinstalled", look);
    return () => { removeEventListener("ohs:install", look); removeEventListener("appinstalled", look); };
  }, []);
  if (!kind) return null;
  return (
    <aside className="tip" role="note">
      <Icon name="download" size="xl" />
      <div className="grow">
        <p style={{ fontWeight: 600 }}>{t.title}</p>
        {kind === "ask" ? <button type="button" className="btn btn-sm" style={{ marginTop: ".5rem" }} onClick={() => { void offered?.prompt(); offered = null; setKind(null); }}>{t.button}</button> : <p className="small muted">{kind === "ios" ? t.ios : t.other}</p>}
      </div>
      <button type="button" className="tip-close" aria-label={t.close} onClick={() => { store.set(KEY, 1); setKind(null); }}><Icon name="x" /></button>
    </aside>
  );
}
