"use client";
/** What can be done with a chapter or a lecture: its new title in a window, and whatever else is given as entries of the list. */
import { type ReactNode, useEffect, useRef } from "react";
import { Modal } from "../dialog";
import { Menu, MenuItem } from "../menu";

export function PartMenu({ label, rename, close, form, children }: { label: string; rename: string; close: string; form: ReactNode; children?: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null);
  // Good news means it is done. After a problem the window stays open with what was typed.
  useEffect(() => { const done = () => box.current?.close(); addEventListener("ohs:said", done); return () => removeEventListener("ohs:said", done); }, []);
  return (
    <>
      <Menu label={label}><MenuItem icon="edit" onClick={() => { box.current!.showModal(); box.current!.querySelector<HTMLInputElement>('input[name="title"]')?.select(); }}>{rename}</MenuItem>{children}</Menu>
      <Modal ref={box} title={rename} close={close}>{form}</Modal>
    </>
  );
}
