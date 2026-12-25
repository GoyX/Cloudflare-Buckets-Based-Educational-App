"use client";
import { saveNews } from "@/app/(admin)/actions";
import { fill } from "@/text/fill";
import { sure } from "../dialog";
import { notSent } from "../form";
import { Menu, MenuItem } from "../menu";
import { working } from "../working";
import { say } from "./act";

/** What can be done with an announcement from the list, without opening it. */
export function NewsMenu({ id, title, live, t }: { id: string; title: string; live: boolean; t: Record<"options" | "stop" | "stopSure" | "delete" | "deleteSure" | "deleteBody", string> }) {
  const act = async (action: "stop" | "delete") => {
    if (!(await sure({ title: fill(action === "stop" ? t.stopSure : t.deleteSure, { title }), body: t.deleteBody, yes: action === "stop" ? t.stop : t.delete }))) return;
    const answer = await working.during(saveNews(action, id, {})).catch((error: unknown) => notSent(error));
    say(answer.note ?? answer.errors?.[0] ?? "");
  };
  return <Menu label={fill(t.options, { title })}>{live && <MenuItem icon="eye-off" onClick={() => void act("stop")}>{t.stop}</MenuItem>}<MenuItem icon="trash" danger onClick={() => void act("delete")}>{t.delete}</MenuItem></Menu>;
}
