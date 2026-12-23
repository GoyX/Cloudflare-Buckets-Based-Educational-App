"use client";
/** A course's cover: chosen, cut to the shape of the cards and made small here, then sent straight to the storage. */
import { useRef, useState } from "react";
import { coverUpload, setCover } from "@/app/(admin)/actions";
import type { AdminText } from "@/text/admin";
import { sure } from "../dialog";
import { notSent } from "../form";
import { Icon } from "../icon";
import { Cover, Notice } from "../parts";
import { working } from "../working";
import { say } from "./act";
import { openImage, picture, putFile } from "./send-file";

export function CoverForm({ id, cover, t }: { id: string; cover: string | null; t: AdminText["cover"] }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState("");
  const go = async (work: () => Promise<{ errors?: string[]; note?: string }>) => {
    setBusy(true);
    setWrong("");
    const answer = await working.during(work()).catch((error: unknown) => notSent(error));
    setBusy(false);
    if (answer.errors) setWrong(answer.errors[0]!);
    if (answer.note) say(answer.note);
  };
  const choose = (file: File | undefined) => file && void go(async () => {
    const image = await openImage(file).catch(() => null);
    if (!image) return { errors: [t.bad] };
    const [large, small] = await Promise.all([1280, 480].map((max) => picture(image, image.naturalWidth, image.naturalHeight, max, 16 / 10)));
    const ready = await coverUpload(id, large!.type, [large!.size, small!.size]);
    if (!ready.files) return ready;
    await Promise.all([large!, small!].map((blob, i) => putFile(ready.files![i]!, blob)));
    return setCover(id, ready.name!, ready.pass!);
  });
  return (
    <>
      {wrong && <Notice kind="error">{wrong}</Notice>}
      <div className="mine"><Cover name={cover} sizes="84px" /><p className="grow muted small">{cover ? t.now : t.none}</p></div>
      <input ref={input} type="file" accept="image/*" hidden aria-label={t.choose} onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} />
      <div className="cluster">
        <button type="button" className="btn btn-sm btn-quiet" aria-busy={busy || undefined} disabled={busy} onClick={() => input.current!.click()}><Icon name="upload" />{cover ? t.change : t.choose}</button>
        {cover && <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => void sure({ title: t.removeSure, yes: t.remove }).then((yes) => { if (yes) void go(() => setCover(id, "", "")); })}>{t.remove}</button>}
      </div>
    </>
  );
}
