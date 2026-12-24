"use client";
import { Name } from "@/ui/name";
import { useState, useSyncExternalStore } from "react";
import type { LectureItem } from "@/server/core/courses";
import { type Forms, clock, count, fill } from "@/text/fill";
import { Go } from "./go";
import { Icon } from "./icon";
import { Stitch } from "./parts";
import { watching } from "./watching";

interface List { id: string; title: string; chapters: { id: string; title: string; lectures: (LectureItem & { share: number })[] }[] }
export function LectureList({ list, t }: { list: List; t: { content: string; progress: string; chapter: string; done: string; lectures: Forms } }) {
  const live = useSyncExternalStore(watching.subscribe, watching.get, watching.atStart);
  const { now } = live;
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const shareOf = (x: { id: string; share: number }) => watching.shareOf(live, x);
  const all = list.chapters.flatMap((c) => c.lectures);
  const label = fill(t.progress, { done: all.filter((x) => shareOf(x) >= 100).length, total: all.length });
  return (
    <aside aria-label={t.content} className="lessons-panel">
      <div className="course-progress"><p style={{ fontWeight: 600 }}><Name>{list.title}</Name></p><Stitch done={all.filter((x) => shareOf(x) >= 100).length} total={all.length} label={label} /><p className="small muted">{label}</p></div>
      <div className="chapters">
        {list.chapters.map((chapter, i) => {
          const here = now ? chapter.lectures.some((x) => x.id === now) : i === 0;
          return (
            <details className="chapter" key={chapter.id} open={touched[chapter.id] ?? here} onToggle={(e) => { const open = e.currentTarget.open; if (open !== (touched[chapter.id] ?? here)) setTouched({ ...touched, [chapter.id]: open }); }}>
              <summary><span><Name>{chapter.title}</Name><span className="chapter-sub">{fill(t.chapter, { n: i + 1, lectures: count(chapter.lectures.length, t.lectures) })}</span></span><Icon name="chevron-down" /></summary>
              <ul className="lessons-list">
                {chapter.lectures.map((x, n) => {
                  const share = shareOf(x);
                  return (
                    <li className="lesson" key={x.id} data-done={share >= 100} data-active={x.id === now}>
                      <Go href={`/watch/${list.id}/${x.id}`} aria-current={x.id === now ? "true" : undefined} play>
                        <span className="lesson-num">{n + 1}</span><span><Name>{x.title}</Name></span>
                        <span className="lesson-end">{x.seconds > 0 && <span className="num">{clock(x.seconds)}</span>}<Icon name="check-circle" size="sm" className="lesson-check" /><Icon name="play-circle" size="sm" className="lesson-play" />{share >= 100 && <span className="sr-only">{t.done}</span>}</span>
                      </Go>
                      <span data-lesson-bar style={{ width: `${share}%` }} />
                    </li>
                  );
                })}
              </ul>
            </details>
          );
        })}
      </div>
    </aside>
  );
}
