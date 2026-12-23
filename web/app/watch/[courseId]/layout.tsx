import { notFound, redirect } from "next/navigation";
import { type ReactNode, Suspense } from "react";
import { get, words } from "@/server/page";
import { LectureList } from "@/ui/lecture-list";

type Props = { params: Promise<{ courseId: string }>; children: ReactNode };
/** The list stays while the lecture next to it changes, so going on to the next one loads only that one. */
export default function Layout({ params, children }: Props) {
  return <main id="main" className="wrap"><div className="watch">{children}<Suspense fallback={null}><List params={params} /></Suspense></div></main>;
}
const List = async ({ params }: Pick<Props, "params">) => {
  const [list, { t }] = await Promise.all([get("watchList", (await params).courseId), words()]);
  if (!list) notFound();
  if ("redirect" in list) redirect(list.redirect!);
  return <LectureList list={list} t={{ content: t.watch.content, progress: t.watch.progress, chapter: t.watch.chapter, done: t.watch.done, lectures: t.units.lectures }} />;
};
