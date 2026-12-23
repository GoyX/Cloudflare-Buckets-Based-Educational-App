import { words } from "@/server/page";
export default async function Loading() {
  const { t } = await words();
  return <section className="stack bones" style={{ gap: "1rem", minWidth: 0 }} aria-busy="true"><span className="sr-only" role="status">{t.shell.loading}</span><div className="player" /><div className="now-playing"><span className="bone" style={{ height: "1.75rem", width: "60%" }} /><span className="bone" style={{ height: "1rem", width: "35%" }} /></div></section>;
}
