"use client";
/** The site's icon: every size is made here from one picture, then sent straight to the storage. */
import { useRef, useState } from "react";
import { iconUpload, setIcon } from "@/app/(admin)/actions";
import manifest from "@/public/manifest.json";
import type { AdminText } from "@/text/admin";
import { sure } from "../dialog";
import { notSent } from "../form";
import { Icon } from "../icon";
import { Notice } from "../parts";
import { iconAt } from "../site-icon";
import { working } from "../working";
import { say } from "./act";
import { openImage, putFile } from "./send-file";

/** The whole picture in the middle of a square. Phones cut an icon to a shape of their own, so those two get a ground and an edge. */
const square = (image: HTMLImageElement, size: number, part: number, ground: boolean) => new Promise<Blob>((resolve, reject) => {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const pen = canvas.getContext("2d")!;
  if (ground) { pen.fillStyle = manifest.background_color; pen.fillRect(0, 0, size, size); }
  const scale = (size * part) / Math.max(image.naturalWidth, image.naturalHeight);
  const [width, height] = [image.naturalWidth * scale, image.naturalHeight * scale];
  pen.imageSmoothingQuality = "high";
  pen.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
  canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("no picture"))), "image/png");
});

export function IconForm({ icon, t }: { icon: string | null; t: AdminText["settings"]["icon"] }) {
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
    if (Math.min(image.naturalWidth, image.naturalHeight) < 192) return { errors: [t.small] };
    // In the order of ICON_SIZES.
    const all = await Promise.all([square(image, 96, 1, false), square(image, 180, 0.86, true), square(image, 192, 1, false), square(image, 512, 1, false), square(image, 512, 0.72, true)]);
    const ready = await iconUpload(all.map((blob) => blob.size));
    if (!ready.files) return ready;
    await Promise.all(all.map((blob, i) => putFile(ready.files![i]!, blob)));
    return setIcon(ready.name!);
  });
  return (
    <>
      <p className="muted small">{t.about}</p>
      {wrong && <Notice kind="error">{wrong}</Notice>}
      <div className="icon-now">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {(["96", "maskable"] as const).map((size) => <img key={size} src={iconAt(icon, size)} alt={size === "96" ? t.now : ""} width={56} height={56} />)}
      </div>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden aria-label={t.choose} onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} />
      <div className="cluster">
        <button type="button" className="btn btn-sm btn-quiet" aria-busy={busy || undefined} disabled={busy} onClick={() => input.current!.click()}><Icon name="upload" />{t.choose}</button>
        {icon && <button type="button" className="btn btn-sm btn-line" disabled={busy} onClick={() => void sure({ title: t.backSure, yes: t.back, danger: false }).then((yes) => { if (yes) void go(() => setIcon("")); })}>{t.back}</button>}
      </div>
      <span className="hint">{t.installed}</span>
    </>
  );
}
