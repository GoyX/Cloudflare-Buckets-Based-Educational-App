import type { Metadata } from "next";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { Ask, Press } from "@/ui/admin/act";
import { Head, Panel } from "@/ui/admin/bits";
import { changeSettings } from "../../actions";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).settings.title });
const RANGES = { maxUploadMb: [1, 500], loginMaxFailures: [3, 50], loginLockMinutes: [1, 1440] } as const;
export default async function Page() {
  const [{ values, fileTypes }, { lang }] = await Promise.all([get("settingsPage"), words()]);
  const all = adminText(lang);
  const t = all.settings;
  const Whole = ({ name, label }: { name: keyof typeof RANGES; label: string }) => <div className="field"><label htmlFor={name}>{label}</label><input type="number" name={name} id={name} className="input" required step={1} min={RANGES[name][0]} max={RANGES[name][1]} defaultValue={values[name]} inputMode="numeric" /></div>;
  return (
    <main id="main" className="wrap">
      <Head title={t.title} up={[{ href: "/dashboard", label: all.back }]} />
      <div style={{ maxWidth: "34rem" }}>
        <Ask action={changeSettings}>
          <Panel id="access" title={t.access}>
            <label className="check"><input type="checkbox" name="signupsOpen" className="switch" defaultChecked={values.signupsOpen} />{t.signups}</label>
            <label className="check"><input type="checkbox" name="oneDeviceLimit" className="switch" defaultChecked={values.oneDeviceLimit} aria-describedby="one-device" />{t.oneDevice}</label>
            <p className="muted small" id="one-device">{t.oneDeviceHint}</p>
            <Whole name="loginMaxFailures" label={t.failures} />
            <Whole name="loginLockMinutes" label={t.minutes} />
          </Panel>
          <Panel id="support" title={t.support}><div className="field"><label htmlFor="supportTelegramUrl">{t.telegram}</label><input type="url" name="supportTelegramUrl" id="supportTelegramUrl" className="input" dir="ltr" required maxLength={200} defaultValue={values.supportTelegramUrl} aria-describedby="telegram-hint" /><span className="hint" id="telegram-hint">{t.telegramHint}</span></div></Panel>
          <Panel id="files" title={t.files}>
            <Whole name="maxUploadMb" label={t.maxMb} />
            <fieldset className="field plain"><legend className="label">{t.types}</legend><div className="cluster" style={{ columnGap: "1.25rem" }}>{fileTypes.map((type) => <label className="check" key={type}><input type="checkbox" name="fileTypes" value={type} defaultChecked={!values.disabledFileTypes.includes(type)} /><span dir="ltr">{type}</span></label>)}</div><span className="hint">{t.typesHint}</span></fieldset>
          </Panel>
          <Press className="btn btn-block">{t.save}</Press>
        </Ask>
      </div>
    </main>
  );
}
