import { type IconName, SPRITE } from "./generated";

export type { IconName };
export const Icon = ({ name, size, flip, fill, className = "", style }: { name: IconName; size?: "sm" | "lg" | "xl"; flip?: boolean; fill?: boolean; className?: string; style?: React.CSSProperties }) => (
  <svg className={["i", size && `i-${size}`, flip && "flip", fill && "i-fill", className].filter(Boolean).join(" ")} aria-hidden="true" style={style}><use href={`${SPRITE}#i-${name}`} /></svg>
);
