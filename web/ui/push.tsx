"use client";
import { useCallback, useEffect, useState } from "react";
import type { Text } from "@/text";
import { Icon } from "./icon";
import { Notice } from "./parts";
import { store } from "./store";

type State = "off" | "on" | "ios" | "denied" | "unsupported";
const WANTED = "ohs:v1:push:on";
const DISMISSED = "ohs:v1:push:dismissed";
const toBytes = (key: string) => Uint8Array.from(atob((key + "===".slice((key.length + 3) % 4)).replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));
const post = async (url: string, body: unknown) => { const answer = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); if (!answer.ok) throw new Error(`${url} ${answer.status}`); };
const serverKey = async () => (await (await fetch("/notifications/key")).json()).key as string;
const sameKey = (s: PushSubscription, key: Uint8Array) => { const used = s.options.applicationServerKey; if (!used) return true; const a = new Uint8Array(used); return a.length === key.length && a.every((b, i) => b === key[i]); };
/** This device's subscription, made anew if the server's key has changed, and told to the server for the present sign-in. */
const connect = async (make: boolean) => {
  const worker = await navigator.serviceWorker.ready;
  let mine = await worker.pushManager.getSubscription();
  if (!mine && !make) return null;
  const key = toBytes(await serverKey());
  if (mine && !sameKey(mine, key)) { await mine.unsubscribe(); mine = null; }
  mine ??= await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await post("/notifications/subscribe", { subscription: mine.toJSON() });
  return mine;
};
const look = async (): Promise<State> => {
  const ios = /iP(ad|hone|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (ios && !matchMedia("(display-mode: standalone)").matches) return "ios";
  if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  if (Notification.permission !== "granted") return "off";
  return (await connect(store.get(WANTED) === true).catch(() => null)) ? "on" : "off";
};
const usePush = () => {
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => { let here = true; void look().then((s) => { if (here) setState(s); }); return () => { here = false; }; }, []);
  const act = useCallback(async (on: boolean) => {
    setBusy(true);
    setFailed(false);
    try {
      if (on) {
        if ((await Notification.requestPermission()) === "granted") { await connect(true); store.set(WANTED, true); }
      } else {
        store.set(WANTED, false);
        const mine = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
        if (mine) { await mine.unsubscribe(); await post("/notifications/unsubscribe", { endpoint: mine.endpoint }); }
      }
      setState(await look());
    } catch { setFailed(true); } finally { setBusy(false); }
  }, []);
  return { state, busy, failed, act };
};

export function PushOffer({ t }: { t: Text["push"] }) {
  const { state, busy, failed, act } = usePush();
  const [closed, setClosed] = useState(true);
  useEffect(() => setClosed(!!store.get(DISMISSED)), []);
  if (closed || state !== "off" || Notification.permission !== "default") return null;
  return (
    <div className="wrap push-prompt">
      <aside className="tip" role="note">
        <Icon name="bell" size="xl" />
        <div className="grow"><p style={{ fontWeight: 600 }}>{t.offerTitle}</p><p className="small muted">{t.offerBody}</p><button type="button" className="btn btn-sm" disabled={busy} aria-busy={busy || undefined} onClick={() => void act(true)}>{t.offerButton}</button>{failed && <Notice kind="error">{t.failed}</Notice>}</div>
        <button type="button" className="tip-close" aria-label={t.close} onClick={() => { store.set(DISMISSED, 1); setClosed(true); }}><Icon name="x" /></button>
      </aside>
    </div>
  );
}
export function PushPanel({ t }: { t: Text["push"] }) {
  const { state, busy, failed, act } = usePush();
  if (!state) return null;
  return (
    <section className="panel push-panel" aria-label={t.label}>
      <div data-state={state}>
        {state === "off" && <><p><b>{t.offTitle}</b></p><p className="muted small">{t.offBody}</p><button type="button" className="btn btn-sm" disabled={busy} aria-busy={busy || undefined} onClick={() => void act(true)}>{t.enable}</button></>}
        {state === "on" && <><p><b>{t.onTitle}</b></p><button type="button" className="btn btn-quiet btn-sm" disabled={busy} aria-busy={busy || undefined} onClick={() => void act(false)}>{t.disable}</button></>}
        {state === "ios" && <><p><b>{t.iosTitle}</b></p><p className="muted small">{t.iosBody}</p></>}
        {state === "denied" && <><p><b>{t.deniedTitle}</b></p><p className="muted small">{t.deniedBody}</p></>}
        {state === "unsupported" && <p className="muted small">{t.unsupported}</p>}
        {failed && <Notice kind="error">{t.failed}</Notice>}
      </div>
    </section>
  );
}
