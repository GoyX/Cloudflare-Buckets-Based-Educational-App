"use client";
import { useEffect } from "react";

/** An address such as /admin/settings#icon opens the section it names and brings it into view. */
export function OpenAt() {
  useEffect(() => {
    const go = () => {
      const id = decodeURIComponent(location.hash.slice(1));
      const found = id ? document.getElementById(id) : null;
      const section = found?.closest("details");
      if (!section) return;
      section.open = true;
      found!.scrollIntoView({ block: "start" });
    };
    go();
    addEventListener("hashchange", go);
    return () => removeEventListener("hashchange", go);
  }, []);
  return null;
}
