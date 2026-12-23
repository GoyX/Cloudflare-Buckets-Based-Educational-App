"use client";
import type { ReactNode } from "react";
import { cancelAll } from "./downloads";
import { forget } from "./search-index";

/** Before signing out, everything of this student leaves the device: downloads, the search index, shown messages, the badge. */
export function LogoutForm({ action, children }: { action: () => Promise<void>; children: ReactNode }) {
  const clear = () => {
    cancelAll();
    forget();
    void navigator.clearAppBadge?.().catch(() => {});
    void navigator.serviceWorker?.ready.then((w) => w.getNotifications()).then((all) => all.forEach((n) => n.close())).catch(() => {});
  };
  return <form action={action} onSubmit={clear}>{children}</form>;
}
