"use client";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { sure as ask } from "../dialog";
import { type Action, Sending, Told, useAsk, useBusy } from "../form";
import { Icon, type IconName } from "../icon";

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
export function Ask({ action, sure, yes, hidden, clear, className = "form", children, label }: { action: Action; sure?: string; yes?: string; hidden?: Record<string, string>; clear?: boolean; className?: string; children: ReactNode; label?: string }) {
  const { outcome, form, pending } = useAsk(action, {
    quiet: true,
    before: () => !sure || ask({ title: sure, yes }),
    after: ({ note }, element) => {
      if (!note) return;
      say(note); // here and not when the page redraws: the row this form is in may be gone by then
      if (clear) element.reset();
      for (const secret of element.querySelectorAll<HTMLInputElement>('input[type="password"]')) secret.value = "";
    },
  });
  return (
    <form {...form} className={className} aria-label={label}>
      <Told outcome={outcome} />
      {Object.entries(hidden ?? {}).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <Sending on={pending}>{children}</Sending>
    </form>
  );
}
export const Press = ({ children, className = "btn", icon, name, value, label, skipChecks }: { children?: ReactNode; className?: string; icon?: IconName; name?: string; value?: string; label?: string; skipChecks?: boolean }) => {
  const busy = useBusy();
  return <button type="submit" className={className} name={name} value={value} aria-label={label} title={label && !children ? label : undefined} aria-busy={busy || undefined} formNoValidate={skipChecks}>{icon && <Icon name={icon} />}{children}</button>;
};
/** One button that does one thing. */
export const Act = ({ action, sure, yes, hidden, children, ...press }: { action: Action; sure?: string; yes?: string; hidden?: Record<string, string>; children?: ReactNode; className?: string; icon?: IconName; label?: string }) => <Ask action={action} sure={sure} yes={yes ?? (typeof children === "string" ? children : undefined)} hidden={hidden} className="act"><Press {...press}>{children}</Press></Ask>;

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
