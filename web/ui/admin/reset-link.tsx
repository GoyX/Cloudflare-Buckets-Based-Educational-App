"use client";
import type { AdminText } from "@/text/admin";
import { type Action, Input, Sending, Send, Told, useAsk } from "../form";
import { CopyText } from "./act";

/** A link to a new password that the super admin passes on, for a student whom no e-mail reaches. */
export function ResetLink({ action, number, t, all }: { action: Action; number: string; t: AdminText["student"]; all: { yourPassword: string; show: string; hide: string } }) {
  const { outcome, form, pending } = useAsk(action);
  return outcome.step ? <div className="stack"><p className="small">{t.linkReady}</p><p className="codes mono small anywhere" dir="ltr">{outcome.step}</p><CopyText text={outcome.step} label={t.linkCopy} done={t.linkCopied} /></div> : (
    <form {...form} className="form"><Told outcome={outcome} /><input type="hidden" name="number" value={number} /><Input field={{ name: "password", label: all.yourPassword, type: "password", auto: "current-password", max: 128 }} words={all} /><Sending on={pending}><Send className="btn btn-quiet btn-sm" icon="key">{t.linkMake}</Send></Sending></form>
  );
}
