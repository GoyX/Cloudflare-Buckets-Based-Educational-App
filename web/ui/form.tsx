"use client";
import { unstable_rethrow } from "next/navigation";
import { type FormEvent, type ReactNode, createContext, useActionState, useContext, useEffect, useRef, useState, useTransition } from "react";
import { useFormStatus } from "react-dom";
import { ar } from "@/text/ar-states";
import { en } from "@/text/en-states";
import { Icon, type IconName } from "./icon";
import { Notice } from "./parts";
import { working } from "./working";

/** What an action answers: sentences ready to read, and the values to keep in the form. */
export interface Outcome { errors?: string[]; note?: string; values?: Record<string, string>; step?: string }
export type Action = (before: Outcome, form: FormData) => Promise<Outcome>;
export interface Field { name: string; label: string; type?: "email" | "password" | "text"; hint?: string; auto?: string; min?: number; max?: number; ltr?: boolean; placeholder?: string; numeric?: boolean; optional?: boolean }

const Busy = createContext(false);
/** What a failed sending says. "Go to that page" also arrives as an error, and is passed on. */
export const notSent = (error: unknown): Outcome => { unstable_rethrow(error); return { errors: [(document.documentElement.lang === "en" ? en : ar).notSent] }; };
/**
 * Sends a form. With the script, what was typed stays when something is wrong or the connection fails; without it, the
 * form is posted the ordinary way. `before` may stop it, `after` hears the answer even if the form is gone by then,
 * and with `quiet` it is the one to show good news.
 */
export const useAsk = (action: Action, { before, after, quiet }: { quiet?: boolean; before?: () => boolean | void | Promise<boolean>; after?: (answer: Outcome, form: HTMLFormElement) => void } = {}) => {
  const [first, run] = useActionState(action, {});
  const [later, setLater] = useState<Outcome>();
  const [round, setRound] = useState(0);
  const [pending, start] = useTransition();
  const outcome = later ?? first;
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (pending) return;
    const { submitter } = event.nativeEvent as SubmitEvent;
    const go = () => { const data = new FormData(form, submitter); start(async () => {
      const answer = await working.during(action(outcome, data)).catch((error: unknown) => ({ ...outcome, note: undefined, ...notSent(error) }));
      after?.(answer, form);
      start(() => { setLater(quiet ? { ...answer, note: undefined } : answer); if (answer.note) setRound((n) => n + 1); });
    }); };
    const may = before?.() ?? true;
    if (may === true) go(); else if (may) void may.then((yes) => { if (yes) go(); });
  };
  return { outcome, round, form: { action: run, onSubmit }, pending };
};
export const Sending = ({ on, children }: { on: boolean; children: ReactNode }) => <Busy value={on}>{children}</Busy>;
export const useBusy = () => { const { pending } = useFormStatus(); return useContext(Busy) || pending; };

export const Send = ({ children, className = "btn btn-block", icon, name, disabled }: { children: ReactNode; className?: string; icon?: IconName; name?: string; disabled?: boolean }) => {
  const pending = useBusy();
  return <button type="submit" className={className} name={name} value={name ? "1" : undefined} aria-busy={pending || undefined} disabled={disabled}>{icon && <Icon name={icon} />}{children}</button>;
};
export function Told({ outcome }: { outcome: Outcome }) {
  const place = useRef<HTMLDivElement>(null);
  // Someone who cannot see the message must be taken to it.
  useEffect(() => { if (outcome.errors?.length || outcome.note) place.current?.focus(); }, [outcome]);
  if (!outcome.errors?.length && !outcome.note) return null;
  return (
    <div ref={place} tabIndex={-1} id="told" style={{ outline: 0 }}>
      {!!outcome.errors?.length && <Notice kind="error">{outcome.errors.length > 1 ? <ul>{outcome.errors.map((e) => <li key={e}>{e}</li>)}</ul> : outcome.errors[0]!}</Notice>}
      {outcome.note && <Notice kind="ok">{outcome.note}</Notice>}
    </div>
  );
}
export function Input({ field, value, words }: { field: Field; value?: string; words: { show: string; hide: string } }) {
  const [shown, setShown] = useState(false);
  const { name, label, type = "text", hint } = field;
  const secret = type === "password";
  const input = (
    <input type={secret && shown ? "text" : type} name={name} id={name} className="input" dir={type === "email" || field.ltr ? "ltr" : undefined} defaultValue={secret ? undefined : value} placeholder={field.placeholder ?? (type === "email" ? "name@example.com" : undefined)}
      required={!field.optional} minLength={field.min} maxLength={field.max} autoComplete={field.auto} inputMode={type === "email" ? "email" : field.numeric ? "numeric" : undefined} autoCapitalize={type === "text" && !field.ltr ? undefined : "none"} spellCheck={type === "text" ? undefined : false} aria-describedby={hint ? `${name}-hint` : undefined} />
  );
  return (
    <div className="field">
      <label htmlFor={name}>{label}</label>
      {secret ? <div className="input-wrap">{input}<button type="button" className="input-toggle" aria-label={shown ? words.hide : words.show} aria-pressed={shown} onClick={() => setShown(!shown)}><Icon name={shown ? "eye-off" : "eye"} /></button></div> : input}
      {hint && <span className="hint" id={`${name}-hint`}>{hint}</span>}
    </div>
  );
}
/** A form that also works before (or without) its script. */
export function Fields({ action, fields, hidden, button, words, between, after, steps }: { action: Action; fields: Field[]; hidden?: Record<string, string>; button: string; words: { show: string; hide: string }; between?: ReactNode; after?: ReactNode; steps?: Record<string, { fields: Field[]; button: string; lede: string }> }) {
  const { outcome, round, form, pending } = useAsk(action);
  const step = outcome.step ? steps?.[outcome.step] : undefined;
  const values = outcome.values ?? {};
  return (
    <>
      <Told outcome={outcome} />
      {step && <p className="muted small">{step.lede}</p>}
      {!(outcome.note && !outcome.step && after) && (
        <form {...form} className="form" key={`${outcome.step ?? "first"}${round}`}>
          {Object.entries({ ...hidden, ...(step ? { step: outcome.step!, ...values } : {}) }).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
          {(step?.fields ?? fields).map((field) => <Input key={field.name} field={field} value={values[field.name]} words={words} />)}
          <Sending on={pending}>{!step && between}<Send>{step?.button ?? button}</Send></Sending>
        </form>
      )}
      {outcome.note && !outcome.step && after}
    </>
  );
}
