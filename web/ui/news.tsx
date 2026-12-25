"use client";
/** Shows "What's new" once, one announcement after the other, when the app has been opened and nothing else wants attention. The window itself is only fetched then. */
import { usePathname } from "next/navigation";
import { Suspense, lazy, useEffect, useState, useSyncExternalStore } from "react";
import type { NewsItem } from "@/server/core/news";
import type { Text } from "@/text";
import { afterSplash } from "./after-splash";
import { useFinder } from "./finder";
import { newsWaiting } from "./news-store";
import { store } from "./store";

const Window = lazy(() => import("./news-window"));
const CLOSED = "ohs:v1:news:closed";
const seen = (id: string) => fetch("/news/seen", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }), keepalive: true }).catch(() => {});

export function News({ t }: { t: Text["news"] }) {
  const id = useSyncExternalStore(newsWaiting.subscribe, newsWaiting.now, newsWaiting.none);
  const path = usePathname();
  const searching = useFinder();
  const [item, setItem] = useState<NewsItem | null>(null);
  // Never over a lecture, a form or another window.
  const busy = searching || /^\/(watch|payment|login|signup|manage|admin)(\/|$)/.test(path);
  useEffect(() => {
    if (!id || busy || item) return;
    // Closed on this device while there was no connection to say so.
    if (store.get(CLOSED) === id) { void seen(id); return newsWaiting.close(id); }
    let gone = false;
    const timer = setTimeout(async () => {
      const answer = await fetch(`/news?id=${id}`).catch(() => null);
      const found = answer?.status === 200 ? ((await answer.json().catch(() => null)) as NewsItem | null) : null;
      await afterSplash();
      if (!gone && found && !document.querySelector("dialog[open]")) setItem(found);
    }, 700);
    return () => { gone = true; clearTimeout(timer); };
  }, [id, busy, item]);
  // Come from its notification or e-mail: it opens also for those who have closed it before.
  useEffect(() => {
    const asked = path === "/" ? new URLSearchParams(location.search).get("news") : null;
    if (asked === null) return;
    history.replaceState(null, "", "/"); // with null the router takes the new address over; with its own state it would write the old one back
    void fetch(`/news?id=${encodeURIComponent(asked)}`).then(async (answer) => { if (answer.status !== 200) return; const found = (await answer.json()) as NewsItem; await afterSplash(); setItem(found); }).catch(() => {});
  }, [path]);
  if (!item) return null;
  const close = () => { store.set(CLOSED, item.id); void seen(item.id); setItem(null); newsWaiting.close(item.id); };
  return <Suspense fallback={null}><Window item={item} t={t} close={close} /></Suspense>;
}
