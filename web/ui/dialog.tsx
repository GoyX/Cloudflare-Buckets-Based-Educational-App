"use client";
/** The app's own windows, built on the browser's <dialog>: it keeps the focus inside, closes with Escape and gives the focus back. */
import { type ReactNode, type Ref, useEffect, useRef, useState } from "react";
import type { Text } from "@/text";
import { Icon } from "./icon";

/** A tap beside the window closes it, but not a selection that was started inside and ended outside. */
const useBeside = (leave: () => void) => {
  const began = useRef(false);
  return {
    onPointerDown: (e: React.PointerEvent) => { began.current = e.target === e.currentTarget; },
    onClick: (e: React.MouseEvent) => { if (began.current && e.target === e.currentTarget) leave(); },
  };
};

export interface Question { title: string; body?: string; yes?: string; danger?: boolean }
let put: ((question: Question, answer: (yes: boolean) => void) => void) | null = null;
/** Asks before something happens. `await sure({ … })` is true only when the person chose to go on. */
export const sure = (question: Question) => new Promise<boolean>((answer) => { if (put) put(question, answer); else answer(window.confirm(question.title)); });

export function Questions({ t }: { t: Text["ask"] }) {
  const [now, setNow] = useState<Question | null>(null);
  const reply = useRef<((yes: boolean) => void) | null>(null);
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    put = (question, answer) => { reply.current?.(false); reply.current = answer; box.current!.returnValue = ""; setNow(question); };
    return () => { put = null; };
  }, []);
  useEffect(() => { if (now && !box.current!.open) box.current!.showModal(); }, [now]);
  const beside = useBeside(() => box.current!.close(""));
  return (
    <dialog ref={box} className="window window-ask" role="alertdialog" aria-labelledby="ask-title" aria-describedby={now?.body ? "ask-body" : undefined} {...beside} onClose={(e) => { const yes = e.currentTarget.returnValue === "yes"; reply.current?.(yes); reply.current = null; }}>
      <form method="dialog" className="window-in">
        <h2 id="ask-title" className="panel-title">{now?.title}</h2>
        {now?.body && <p id="ask-body" className="muted small">{now.body}</p>}
        <div className="window-acts">
          <button type="submit" value="" className="btn btn-line" autoFocus>{t.cancel}</button>
          <button type="submit" value="yes" className={now?.danger === false ? "btn" : "btn btn-danger"}>{now?.yes ?? t.go}</button>
        </div>
      </form>
    </dialog>
  );
}

/** A window with a title and a cross. Its content is always in the page, so forms inside work like any other. */
export function Modal({ ref, title, close, children }: { ref: Ref<HTMLDialogElement>; title: ReactNode; close: string; children: ReactNode }) {
  const own = useRef<HTMLDialogElement>(null);
  const beside = useBeside(() => own.current!.close());
  return (
    <dialog ref={(el) => { own.current = el; if (typeof ref === "function") ref(el); else if (ref) ref.current = el; }} className="window" aria-label={typeof title === "string" ? title : undefined} {...beside}>
      <div className="window-in">
        <div className="between"><h2 className="panel-title">{title}</h2><button type="button" className="window-x" aria-label={close} onClick={() => own.current!.close()}><Icon name="x" /></button></div>
        {children}
      </div>
    </dialog>
  );
}
