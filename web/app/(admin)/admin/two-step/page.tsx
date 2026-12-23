import type { Metadata } from "next";
import { renderSVG } from "uqr";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { fill } from "@/text/fill";
import { Ask, Press } from "@/ui/admin/act";
import { Badge, Head } from "@/ui/admin/bits";
import { TwoStepSetup } from "@/ui/admin/two-step";
import { Input } from "@/ui/form";
import { twoStepOff, twoStepOn } from "../../actions";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).twoStep.title });
export default async function Page() {
  const [state, { lang }] = await Promise.all([get("twoStep"), words()]);
  const all = adminText(lang);
  const t = all.twoStep;
  return (
    <main id="main" className="wrap-form">
      <Head title={t.title} up={[{ href: "/dashboard", label: all.back }]} beside={<Badge kind={state.on ? "ok" : undefined}>{state.on ? t.on : t.off}</Badge>}><p className="lede">{t.about}</p></Head>
      <section className="panel stack" aria-label={t.title}>
        {state.setup ? (
          <TwoStepSetup action={twoStepOn} setup={state.setup.sealed} t={{ ...t, copy: all.copy, copied: all.copied }}>
            <p>{t.scan}</p>
            {/* Drawn here, on this server: the key is never sent anywhere else. Always dark on light, or cameras cannot read it. */}
            <div className="qr" role="img" aria-label={t.qr} dangerouslySetInnerHTML={{ __html: renderSVG(state.setup.link, { border: 2 }) }} />
            <p className="small muted">{t.orKey}<br /><bdi dir="ltr" className="mono anywhere">{state.setup.key.replace(/(.{4})/g, "$1 ").trim()}</bdi></p>
            <p className="small"><a className="link" href={state.setup.link}>{t.openApp}</a></p>
          </TwoStepSetup>
        ) : (
          <><p>{fill(t.left, { n: state.codesLeft })}</p><Ask action={twoStepOff}><Input field={{ name: "password", label: all.yourPassword, type: "password", auto: "current-password", max: 128 }} words={all} /><Press className="btn btn-danger">{t.turnOff}</Press></Ask></>
        )}
      </section>
    </main>
  );
}
