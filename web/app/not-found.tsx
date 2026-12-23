import { words } from "@/server/page";
import { Go } from "@/ui/go";
import { State } from "@/ui/parts";
export default async function NotFound() { const { t } = await words(); return <State icon="search" title={t.states.missingTitle} body={t.states.missingBody}><Go href="/" className="btn">{t.states.home}</Go><Go href="/courses" className="btn btn-line">{t.shell.courses}</Go></State>; }
