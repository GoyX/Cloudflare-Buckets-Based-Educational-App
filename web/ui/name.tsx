import type { ReactNode } from "react";
/**
 * Text from the database inside a sentence: kept apart from the words around it, and read in its own direction. A title
 * with Arabic in it is read as Arabic even when it begins with an English word.
 */
export const Name = ({ children, className }: { children: ReactNode; className?: string }) => <bdi className={className} dir={/[\u0600-\u06ff]/.test([children].flat().join("")) ? "rtl" : "ltr"}>{children}</bdi>;
