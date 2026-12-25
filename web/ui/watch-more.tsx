"use client";
import { useContext } from "react";
import { Go } from "./go";
import { Icon } from "./icon";
import { Menu } from "./menu";
import { AutoNext } from "./player";

/** What is needed now and then, behind three dots: whether the next lecture starts by itself, and help. */
export function WatchMore({ help, t }: { help: string; t: { more: string; autoNext: string; help: string } }) {
  const auto = useContext(AutoNext);
  return (
    <Menu label={t.more} className="menu-roomy">
      {auto && <label className="menu-item check"><input type="checkbox" className="switch" checked={auto.on} onChange={(e) => auto.set(e.target.checked)} />{t.autoNext}</label>}
      <Go className="menu-item" href={help}><Icon name="help" />{t.help}</Go>
    </Menu>
  );
}
