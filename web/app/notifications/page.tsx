import type { Metadata } from "next";
import { readAll } from "@/app/actions";
import { get, words } from "@/server/page";
import { Ago } from "@/ui/ago";
import { Send } from "@/ui/form";
import { Icon, type IconName } from "@/ui/icon";
import { Empty } from "@/ui/parts";

const ICONS: Record<string, IconName> = { files: "download", lecture: "play-circle", status: "info", support: "mail", payment: "check-circle", news: "bell", chat: "chat" };
export const generateMetadata = async (): Promise<Metadata> => ({ title: (await words()).t.notices.title });
export default async function Page() {
  const [{ items }, { t, lang }] = await Promise.all([get("notifications"), words()]);
  return (
    <main id="main" className="wrap-narrow stack">
      <header className="between notif-head">
        <h1>{t.notices.title}</h1>
        {items.some((n) => n.unread) && <form action={readAll}><input type="hidden" name="readAll" value="1" /><Send className="btn btn-quiet btn-sm" icon="check">{t.notices.readAll}</Send></form>}
      </header>
      {items.length === 0 ? <Empty panel icon="bell" title={t.notices.emptyTitle} body={t.notices.emptyBody} /> : (
        <ul className="notif-list">
          {items.map((n) => (
            // A plain link: opening one marks it as read, so it must never be fetched in advance.
            <li key={n.id}><a className={`notif${n.unread ? " is-unread" : ""}`} href={`/notifications/${n.id}/open`}>
              <span className="notif-icon" aria-hidden="true"><Icon name={ICONS[n.kind] ?? "bell"} /></span>
              <span className="grow">{n.unread && <span className="sr-only">{t.notices.unread}</span>}<span className="notif-title" dir="auto">{n.title}</span><span className="notif-body" dir="auto">{n.body}</span><Ago at={n.at} lang={lang} now={t.notices.now} /></span>
              {n.unread && <span className="notif-dot" aria-hidden="true" />}
            </a></li>
          ))}
        </ul>
      )}
    </main>
  );
}
