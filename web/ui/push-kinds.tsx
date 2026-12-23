"use client";
import type { Text } from "@/text";
import { type Action, Send, Sending, Told, useAsk } from "./form";

const KINDS = ["lecture", "files", "payment", "support", "status"] as const;
export function PushKinds({ t, quiet, action }: { t: Text["push"]; quiet: { off: string[]; from: number | null; to: number | null }; action: Action }) {
  const { outcome, form, pending } = useAsk(action);
  const Hour = ({ name, label, value }: { name: string; label: string; value: number | null }) => (
    <div className="field grow"><label htmlFor={name}>{label}</label><select className="select" id={name} name={name} defaultValue={value ?? ""}><option value="">{t.quietOff}</option>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{`${String(h).padStart(2, "0")}:00`}</option>)}</select></div>
  );
  return (
    <form {...form} className="panel form" key={JSON.stringify(quiet)}>
      <fieldset style={{ border: 0, margin: 0, padding: 0 }}><legend className="panel-title">{t.whatTitle}</legend>{KINDS.map((k) => <label className="check" key={k}><input type="checkbox" className="switch" name="on" value={k} defaultChecked={!quiet.off.includes(k)} />{t.kinds[k]}</label>)}</fieldset>
      <div><h2 className="label">{t.quiet}</h2><p className="hint">{t.quietHint}</p></div>
      <div className="cluster" style={{ flexWrap: "nowrap" }}><Hour name="from" label={t.quietFrom} value={quiet.from} /><Hour name="to" label={t.quietTo} value={quiet.to} /></div>
      <Told outcome={outcome} />
      <Sending on={pending}><Send className="btn btn-sm btn-quiet">{t.save}</Send></Sending>
    </form>
  );
}
