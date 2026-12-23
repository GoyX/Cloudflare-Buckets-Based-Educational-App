"use client";
import { useRouter } from "next/navigation";
import { startTransition } from "react";
import { ar } from "@/text/ar-states";
import { en } from "@/text/en-states";
import { State } from "@/ui/parts";

/** The service could not answer. The rest of the app stays usable, and "again" asks the server anew. */
export default function Failed({ reset }: { error: Error; reset: () => void }) {
  const router = useRouter();
  const t = typeof document !== "undefined" && document.documentElement.lang === "en" ? en : ar;
  return <State icon="alert" error title={t.errorTitle} body={t.errorBody}><button type="button" className="btn" onClick={() => startTransition(() => { router.refresh(); reset(); })}>{t.retry}</button><a href="/" className="btn btn-line">{t.home}</a></State>;
}
