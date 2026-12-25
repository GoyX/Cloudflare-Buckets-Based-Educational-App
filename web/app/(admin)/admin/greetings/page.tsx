import type { Metadata } from "next";
import { get, words } from "@/server/page";
import { text } from "@/text";
import { adminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { PARTS } from "@/text/parts-of-day";
import { Ask, Press } from "@/ui/admin/act";
import { Badge, Drawer, Head } from "@/ui/admin/bits";
import { OpenAt } from "@/ui/admin/open-at";
import { saveGreetings } from "../../actions";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).greetings.title });
export default async function Page() {
  const [now, { lang }] = await Promise.all([get("greetingsPage"), words()]);
  const all = adminText(lang);
  const g = all.greetings;
  return (
    <main id="main" className="wrap">
      <Head title={g.title} up={[{ href: "/dashboard", label: all.back }]}><p className="lede">{g.about}</p></Head>
      <OpenAt />
      <Ask action={saveGreetings} className="form settings">
        <p className="muted small">{g.how}</p>
        <div className="drawers">
          {PARTS.map((part) => {
            const written = now.ar[part].length + now.en[part].length;
            return (
              <Drawer key={part} level={2} id={part} icon="clock" title={g.parts[part]} beside={written > 0 ? <Badge kind="ok">{fill(g.count, { n: written })}</Badge> : undefined}>
                {(["ar", "en"] as const).map((l) => (
                  <div className="field" key={l}>
                    <label htmlFor={`${l}-${part}`}>{g[l]}</label>
                    <textarea id={`${l}-${part}`} name={`${l}-${part}`} className="textarea" dir={l === "ar" ? "rtl" : "ltr"} lang={l} rows={4} maxLength={2000} defaultValue={now[l][part].join("\n")} aria-describedby={`${l}-${part}-plain`} />
                    <span className="hint" id={`${l}-${part}-plain`}>{fill(g.plain, { text: "" })}<bdi>{text(l).home.greetings[part][0]}</bdi></span>
                  </div>
                ))}
              </Drawer>
            );
          })}
        </div>
        <Press className="btn btn-block">{g.save}</Press>
      </Ask>
    </main>
  );
}
