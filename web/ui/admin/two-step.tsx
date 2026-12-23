"use client";
import { type ReactNode, startTransition, useActionState } from "react";
import type { AdminText } from "@/text/admin";
import { type Action, Told } from "../form";
import { Notice } from "../parts";
import { CopyText } from "./act";

/** The last step: a first code from the phone, and then the emergency codes, shown once. */
export function TwoStepSetup({ action, setup, t, children }: { action: Action; setup: string; t: AdminText["twoStep"] & Pick<AdminText, "copy" | "copied">; children: ReactNode }) {
  const [outcome, run, pending] = useActionState(action, {});
  if (outcome.step) {
    return (
      <div className="stack">
        <Notice kind="ok"><div><strong>{t.codes}</strong><p>{t.codesAbout}</p></div></Notice>
        <ul className="codes mono" dir="ltr">{outcome.step.split("\n").map((code) => <li key={code}>{code}</li>)}</ul>
        <div className="cluster"><CopyText text={outcome.step} label={t.copy} done={t.copied} /><button type="button" className="btn" onClick={() => location.reload()}>{t.done}</button></div>
      </div>
    );
  }
  return (
    <div className="stack">
      {children}
      <form action={run} className="form" onSubmit={(event) => { event.preventDefault(); const data = new FormData(event.currentTarget); if (!pending) startTransition(() => run(data)); }}>
        <Told outcome={outcome} />
        <input type="hidden" name="setup" value={setup} />
        <p>{t.type}</p>
        <div className="field"><label htmlFor="code">{t.code}</label><input id="code" name="code" className="input num" dir="ltr" inputMode="numeric" autoComplete="one-time-code" required maxLength={9} pattern="[0-9٠-٩ ]{6,9}" /></div>
        <button type="submit" className="btn btn-block" aria-busy={pending || undefined}>{t.turnOn}</button>
      </form>
    </div>
  );
}
