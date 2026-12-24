import type { Metadata } from "next";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { Head } from "@/ui/admin/bits";
import { SlidesForm } from "@/ui/admin/slides-form";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).slides.title });
export default async function Page() {
  const [now, { t, lang }] = await Promise.all([get("slidesPage"), words()]);
  const all = adminText(lang);
  return (
    <main id="main" className="wrap">
      <Head title={all.slides.title} up={[{ href: "/dashboard", label: all.back }]}><p className="muted">{all.slides.about}</p></Head>
      <div style={{ maxWidth: "40rem" }}><SlidesForm now={now} t={all.slides} words={t.home.slides} lang={lang} /></div>
    </main>
  );
}
