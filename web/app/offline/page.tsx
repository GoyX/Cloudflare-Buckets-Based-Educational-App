import { words } from "@/server/page";
import { State } from "@/ui/parts";
export default async function Page() { const { t } = await words(); return <State icon="wifi-off" title={t.states.offlineTitle} body={t.states.offlineBody}><a href="/" className="btn">{t.states.retry}</a></State>; }
