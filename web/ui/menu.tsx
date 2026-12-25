"use client";
/** Actions behind three dots. The browser's popover keeps the list above everything and closes it with Escape or a tap elsewhere. */
import { type ReactNode, useId, useRef } from "react";
import { Icon, type IconName } from "./icon";

export function Menu({ label, id, button: own, className, children }: { label: string; id?: string; /** instead of three dots */ button?: { className: string; inside: ReactNode }; className?: string; children: ReactNode }) {
  const key = `m${useId().replace(/\W/g, "")}`;
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const hide = () => { if (list.current?.matches(":popover-open")) list.current.hidePopover(); };
  /** Beside its button, on the side that has room. */
  const place = () => {
    const at = button.current!.getBoundingClientRect();
    const { style } = list.current!;
    const low = at.bottom > innerHeight * 0.55;
    const left = at.left < innerWidth / 2;
    Object.assign(style, { top: low ? "auto" : `${at.bottom + 4}px`, bottom: low ? `${innerHeight - at.top + 4}px` : "auto", left: left ? `${Math.max(8, at.left)}px` : "auto", right: left ? "auto" : `${Math.max(8, document.documentElement.clientWidth - at.right)}px` });
  };
  const items = () => [...list.current!.querySelectorAll<HTMLElement>("button:not(:disabled), a[href], input")];
  const move = (e: React.KeyboardEvent) => {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: (at + 1) % all.length, ArrowUp: (at - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    all[to]?.focus();
  };
  const toggled = (e: React.ToggleEvent) => {
    if (e.newState !== "open") return void removeEventListener("scroll", hide);
    items()[0]?.focus({ preventScroll: true });
    addEventListener("scroll", hide, { once: true, passive: true });
  };
  return (
    <>
      <button ref={button} type="button" id={id} className={own?.className ?? "doc-tool menu-button"} popoverTarget={key} aria-label={label} title={label} onClick={place}>{own?.inside ?? <Icon name="more" />}</button>
      <div ref={list} id={key} popover="auto" className={className ? `menu ${className}` : "menu"} role="group" aria-label={label} onKeyDown={move} onToggle={toggled} onClick={(e) => { if ((e.target as Element).closest("button, a")) hide(); }}>{children}</div>
    </>
  );
}
export const MenuItem = ({ icon, id, danger, disabled, onClick, children, label }: { icon: IconName; id?: string; danger?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode; label?: string }) => (
  <button type="button" id={id} className={danger ? "menu-item is-danger" : "menu-item"} disabled={disabled} aria-label={label} onClick={onClick}><Icon name={icon} />{children}</button>
);
