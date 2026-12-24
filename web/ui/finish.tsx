"use client";
/** "Finished", set by the student: a button beside the video, and a way to choose several lectures on the course's page. */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Text } from "@/text";
import { count } from "@/text/fill";
import { Icon } from "./icon";
import { Notice } from "./parts";
import { PLACES } from "./places";
import { store } from "./store";
import { watching } from "./watching";
import { working } from "./working";

type Words = Text["finish"];
/** Answers what went wrong, or nothing. The ticks are drawn at once and put back if the server does not agree. */
const save = async (courseId: string, lectures: string[], done: boolean, t: Words): Promise<string | null> => {
  const undo = watching.mark(Object.fromEntries(lectures.map((id) => [id, done ? 100 : 0])));
  const answer = await working.during(fetch("/lectures/finished", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ courseId, lectures, done }), keepalive: lectures.length < 200 }).catch(() => null));
  if (answer?.ok) {
    const { shares } = (await answer.json().catch(() => ({ shares: {} }))) as { shares: Record<string, number> };
    watching.mark(shares);
    // The place kept on this device would bring a lecture that was opened again back to its end.
    if (!done) store.set(PLACES, Object.fromEntries(Object.entries(store.get<Record<string, unknown>>(PLACES) ?? {}).filter(([id]) => shares[id] !== 0)));
    return null;
  }
  undo();
  if (answer?.status === 401) window.dispatchEvent(new Event("ohs:signed-out"));
  return answer?.status === 409 ? t.off : t.failed;
};

export function FinishButton({ courseId, id, done, t }: { courseId: string; id: string; done: boolean; t: Words }) {
  const { shares, marks } = useSyncExternalStore(watching.subscribe, watching.get, watching.atStart);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState("");
  const on = Math.max(marks[id] ?? (done ? 100 : 0), shares[id] ?? 0) >= 100;
  const press = async () => { if (busy) return; setBusy(true); setWrong(""); setWrong((await save(courseId, [id], !on, t)) ?? ""); setBusy(false); };
  return (
    <>
      <button type="button" className={on ? "btn btn-sm btn-quiet finish is-done" : "btn btn-sm btn-line finish"} aria-pressed={on} title={on ? t.undo : undefined} onClick={() => void press()}><Icon name="check-circle" />{on ? t.marked : t.mark}</button>
      {wrong && <span className="finish-wrong small" role="alert">{wrong}</span>}
    </>
  );
}

/* ---------- choosing several on the course's page ---------- */
interface Picking { on: boolean; ids: ReadonlySet<string> }
let state: Picking = { on: false, ids: new Set() };
const START = state;
const listeners = new Set<() => void>();
const put = (next: Picking) => { state = next; for (const tell of listeners) tell(); };
export const picking = {
  subscribe: (tell: () => void) => { listeners.add(tell); return () => void listeners.delete(tell); },
  get: () => state,
  atStart: () => START,
  open: () => put({ on: true, ids: new Set() }),
  shut: () => put({ on: false, ids: new Set() }),
  set: (ids: string[], on: boolean) => { const next = new Set(state.ids); for (const id of ids) if (on) next.add(id); else next.delete(id); put({ on: state.on, ids: next }); },
};
export const usePicking = () => useSyncExternalStore(picking.subscribe, picking.get, picking.atStart);

export function PickLectures({ courseId, all, t }: { courseId: string; all: string[]; t: Words }) {
  const { on, ids } = usePicking();
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState("");
  const [told, setTold] = useState("");
  const button = useRef<HTMLButtonElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const shut = () => { picking.shut(); setWrong(""); button.current?.focus({ preventScroll: true }); };
  useEffect(() => () => picking.shut(), []);
  useEffect(() => {
    if (!on) return;
    const press = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector("dialog[open], .finder")) shut(); };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, [on]);
  const full = ids.size === all.length;
  const send = async (done: boolean) => {
    const chosen = all.filter((id) => ids.has(id));
    if (busy) return;
    if (!chosen.length) return setWrong(t.nothing);
    setBusy(true); setWrong("");
    const problem = await save(courseId, chosen, done, t);
    setBusy(false);
    if (problem) return setWrong(problem);
    setTold(count(chosen.length, t.saved));
    shut();
  };
  return (
    <>
      <button ref={button} type="button" className="btn btn-sm btn-quiet" aria-expanded={on} onClick={() => (on ? shut() : (setTold(""), picking.open()))}><Icon name={on ? "x" : "list"} />{on ? t.cancel : t.select}</button>
      <span className="sr-only" role="status">{told}</span>
      <div ref={bar} className="pick-bar" data-on={on || undefined} inert={!on} role="group" aria-label={t.bar}>
        {wrong && <Notice kind="error">{wrong}</Notice>}
        <div className="pick-in">
          <strong className="grow" aria-live="polite">{count(ids.size, { ...t.selected, ...(ids.size ? {} : { many: t.nothing }) })}</strong>
          <button type="button" className="btn btn-sm btn-line" onClick={() => picking.set(all, !full)}>{full ? t.none : t.all}</button>
          <button type="button" className="btn btn-sm btn-quiet" disabled={!ids.size} onClick={() => void send(false)}>{t.setOpen}</button>
          <button type="button" className="btn btn-sm" disabled={!ids.size} aria-busy={busy || undefined} onClick={() => void send(true)}><Icon name="check" />{t.setDone}</button>
        </div>
      </div>
    </>
  );
}
