"use client";
import { useRef, useState } from "react";
import type { Text } from "@/text";
import { diary } from "./diary";
import { type Action, Send, Sending, Told, useAsk } from "./form";

const collect = () => {
  const n = navigator as Navigator & { connection?: { effectiveType?: string; downlink?: number; rtt?: number; saveData?: boolean }; standalone?: boolean };
  const context = {
    url: location.pathname, ref: URL.canParse(document.referrer) ? new URL(document.referrer).pathname : "", lang: n.language, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, screen: `${screen.width}x${screen.height}`, viewport: `${innerWidth}x${innerHeight}`, dpr: devicePixelRatio,
    online: n.onLine, conn: n.connection?.effectiveType, downlink: n.connection?.downlink, rtt: n.connection?.rtt, saveData: !!n.connection?.saveData, standalone: matchMedia("(display-mode: standalone)").matches || n.standalone === true, dark: matchMedia("(prefers-color-scheme: dark)").matches, pageAgeSec: Math.round(performance.now() / 1000),
  };
  const log = diary.entries();
  let text = JSON.stringify({ context, log });
  while (text.length > 40_000 && log.length > 5) { log.shift(); text = JSON.stringify({ context, log }); }
  return text;
};
export function SupportForm({ t, guest, action, start }: { t: Omit<Text["support"], "help" | "steps">; guest: boolean; action: Action; start: { page: string; issue: string; from: string } }) {
  const { outcome, round, form, pending } = useAsk(action, { before: () => { try { diag.current!.value = collect(); } catch { /* the message matters more */ } }, after: (answer) => { if (answer.note) { setPage(""); setLength(0); } } });
  const v = outcome.values ?? start as Record<string, string>;
  const [page, setPage] = useState(v.page ?? "");
  const [length, setLength] = useState(0);
  const diag = useRef<HTMLInputElement>(null);
  const chosen = t.pages.find((p) => p.key === page);
  return (
    <form {...form} className="panel form" key={round}>
      <Told outcome={outcome} />
      {guest && <>
        <div className="field"><label htmlFor="guestName">{t.name}</label><input type="text" name="guestName" id="guestName" className="input" maxLength={60} autoComplete="name" required defaultValue={v.guestName} /></div>
        <div className="field"><label htmlFor="guestContact">{t.contact}</label><input type="text" name="guestContact" id="guestContact" className="input" dir="auto" maxLength={120} autoComplete="email" placeholder={t.contactHint} required defaultValue={v.guestContact} /></div>
      </>}
      <div className="field"><label htmlFor="supportPage">{t.page}</label><select name="page" id="supportPage" className="select" required value={page} onChange={(e) => setPage(e.target.value)}><option value="">{t.choosePage}</option>{t.pages.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</select></div>
      {/* Without scripts every problem is listed under its page, so the form can still be sent. */}
      <div className="field"><label htmlFor="supportIssue">{t.issue}</label><select key={page} name="issue" id="supportIssue" className="select" required defaultValue={v.issue}><option value="">{chosen ? t.chooseIssue : t.choosePageFirst}</option>{chosen ? chosen.issues.map((i) => <option key={i.key} value={i.key}>{i.label}</option>) : t.pages.map((p) => <optgroup key={p.key} label={p.label}>{p.issues.map((i) => <option key={i.key} value={i.key}>{i.label}</option>)}</optgroup>)}</select></div>
      <div className="field"><label htmlFor="supportMessage">{t.message}</label><textarea name="message" id="supportMessage" className="textarea" rows={5} required minLength={10} maxLength={1500} placeholder={t.messageHint} defaultValue={v.message} onChange={(e) => setLength(e.target.value.length)} /><span className="hint num" style={{ justifySelf: "start" }}>{length} / 1500</span></div>
      <input type="hidden" name="from" value={v.from ?? ""} /><input type="hidden" name="diag" ref={diag} />
      <details className="small muted"><summary style={{ cursor: "pointer", fontWeight: 600, color: "var(--ink)" }}>{t.dataTitle}</summary><ul style={{ marginTop: ".5rem", display: "grid", gap: ".25rem", listStyle: "disc", paddingInlineStart: "1.25rem" }}>{t.data.map((line) => <li key={line}>{line}</li>)}</ul></details>
      <Sending on={pending}><Send icon="send">{t.send}</Send></Sending>
    </form>
  );
}
