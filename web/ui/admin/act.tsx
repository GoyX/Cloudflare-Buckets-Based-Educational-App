"use client";
import { type ReactNode, createContext, startTransition, useActionState, useContext, useEffect, useRef, useState } from "react";
import { type Action, Told } from "../form";
import { Icon, type IconName } from "../icon";

const Busy = createContext(false);
export const say = (text: string) => window.dispatchEvent(new CustomEvent("ohs:said", { detail: text }));
/** Good news in one place at the foot of the screen: what was acted on is often gone from the page by then. */
export function Toast() {
  const [text, setText] = useState("");
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const show = (event: Event) => { setText((event as CustomEvent<string>).detail); clearTimeout(timer); timer = setTimeout(() => setText(""), 5000); };
    window.addEventListener("ohs:said", show);
    return () => { clearTimeout(timer); window.removeEventListener("ohs:said", show); };
  }, []);
  return <div role="status" className={text ? "toast" : undefined}>{text}</div>;
}

/** A form of the admin area. It asks first when `sure` is given, keeps what was typed after a problem, and works without its script. */
export function Ask({ action, sure, hidden, clear, className = "form", children, label }: { action: Action; sure?: string; hidden?: Record<string, string>; clear?: boolean; className?: string; children: ReactNode; label?: string }) {
  const [outcome, run, pending] = useActionState(action, {});
  const [ready, setReady] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => setReady(true), []);
  useEffect(() => {
    if (!outcome.note) return;
    say(outcome.note);
    if (clear) form.current?.reset();
    for (const secret of form.current?.querySelectorAll<HTMLInputElement>('input[type="password"]') ?? []) secret.value = "";
  }, [outcome, clear]);
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || (sure && !window.confirm(sure))) return;
    const data = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    startTransition(() => run(data));
  };
  return (
    <Busy value={pending}>
      <form ref={form} action={run} onSubmit={submit} className={className} aria-label={label}>
        <Told outcome={ready ? { errors: outcome.errors } : outcome} />
        {Object.entries(hidden ?? {}).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
        {children}
      </form>
    </Busy>
  );
}
export const Press = ({ children, className = "btn", icon, name, value, label, skipChecks }: { children?: ReactNode; className?: string; icon?: IconName; name?: string; value?: string; label?: string; skipChecks?: boolean }) => {
  const busy = useContext(Busy);
  return <button type="submit" className={className} name={name} value={value} aria-label={label} title={label && !children ? label : undefined} aria-busy={busy || undefined} formNoValidate={skipChecks}>{icon && <Icon name={icon} />}{children}</button>;
};
/** One button that does one thing. */
export const Act = ({ action, sure, hidden, children, ...press }: { action: Action; sure?: string; hidden?: Record<string, string>; children?: ReactNode; className?: string; icon?: IconName; label?: string }) => <Ask action={action} sure={sure} hidden={hidden} className="act"><Press {...press}>{children}</Press></Ask>;

/** Something behind a button that opens in place. */
export function Fold({ label, icon, className = "btn btn-sm btn-quiet", children, name }: { label: string; icon?: IconName; className?: string; children: ReactNode; name?: string }) {
  return <details className="fold"><summary className={className} aria-label={name} title={name}>{icon && <Icon name={icon} />}{!name && label}</summary><div className="fold-body">{children}</div></details>;
}
export function CopyText({ text, label, done }: { text: string; label: string; done: string }) {
  const [copied, setCopied] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); } catch { area.current!.hidden = false; return area.current!.select(); }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return <><button type="button" className="btn btn-quiet" onClick={() => void copy()}><Icon name="copy" />{label}</button><span className={copied ? "copied is-on" : "copied"} role="status">{copied ? done : ""}</span><textarea ref={area} className="textarea mono" readOnly hidden value={text} rows={12} /></>;
}
