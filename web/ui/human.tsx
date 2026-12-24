"use client";
/** Cloudflare's check that a person is filling in the form. It stays unseen unless it has a doubt. */
import { useEffect, useRef } from "react";
import { useBusy } from "./form";

interface Turnstile { render(place: HTMLElement, options: object): string; reset(id: string): void; remove(id: string): void }
declare global { interface Window { turnstile?: Turnstile } }
let loading: Promise<Turnstile> | null = null;
const load = () => (loading ??= new Promise<Turnstile>((resolve, reject) => {
  const script = document.createElement("script");
  script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
  script.async = true;
  script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile")));
  script.onerror = () => { loading = null; script.remove(); reject(new Error("turnstile")); };
  document.head.append(script);
}));
export function Human({ siteKey, lang }: { siteKey: string; lang: string }) {
  const place = useRef<HTMLDivElement>(null);
  const widget = useRef<{ api: Turnstile; id: string } | null>(null);
  const busy = useBusy();
  const sent = useRef(false);
  useEffect(() => {
    if (!siteKey) return;
    let gone = false;
    load().then((api) => { if (!gone) widget.current = { api, id: api.render(place.current!, { sitekey: siteKey, language: lang, theme: { ward: "light", theatre: "dark" }[document.documentElement.dataset.mode ?? ""] ?? "auto", appearance: "interaction-only", "response-field-name": "human", size: "flexible" }) }; }).catch(() => {});
    return () => { gone = true; const it = widget.current; widget.current = null; it?.api.remove(it.id); };
  }, [siteKey, lang]);
  // An answer is good for one sending only.
  useEffect(() => { if (busy) sent.current = true; else if (sent.current) { sent.current = false; const it = widget.current; it?.api.reset(it.id); } }, [busy]);
  return siteKey ? <div ref={place} className="human" /> : null;
}
