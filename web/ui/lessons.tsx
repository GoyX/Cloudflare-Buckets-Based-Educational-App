"use client";
import { Name } from "@/ui/name";
import { useSyncExternalStore } from "react";
import type { Text } from "@/text";
import { clock, fill } from "@/text/fill";
import { picking, usePicking } from "./finish";
import { Go } from "./go";
import { Icon } from "./icon";
import { watching } from "./watching";

/**
 * The lectures of a chapter. Next.js sends a page as HTML and again as data; drawn here, that data is one short row for
 * each lecture ([title, seconds, id, finished]) and not the whole markup, which halves the page of a course with 300 lectures.
 * The id is there only for people who may open the lecture.
 */
export type LessonRow = [title: string, seconds: number, id?: string, done?: 0 | 1];
export const Lessons = ({ rows, to, locked, done: said, t }: { rows: LessonRow[]; to: string; locked: string; done: string; t: Text["finish"] | null }) => {
  const now = useSyncExternalStore(watching.subscribe, watching.get, watching.atStart);
  const { on, ids } = usePicking();
  const mine = rows.flatMap(([, , id]) => id ?? []);
  const full = mine.length > 0 && mine.every((id) => ids.has(id));
  return (
    <>
      {t && on && mine.length > 1 && <label className="check pick-all"><input type="checkbox" checked={full} onChange={() => picking.set(mine, !full)} />{t.chapter}</label>}
      <ul className="lessons-list" data-picking={(t && on) || undefined}>
        {rows.map(([title, seconds, id, finished], n) => {
          const done = !!id && watching.shareOf(now, { id, share: finished ? 100 : 0 }) >= 100;
          const inside = (
            <>
              <span className="lesson-num">{n + 1}</span>
              <span><Name>{title}</Name></span>
              <span className="lesson-end">{seconds > 0 && <span className="num">{clock(seconds)}</span>}{id && <Icon name="check-circle" size="sm" className="lesson-check" />}<Icon name={id ? "play-circle" : "lock"} size="sm" className="lesson-play" />{!id && <span className="sr-only">{locked}</span>}{done && <span className="sr-only">{said}</span>}</span>
            </>
          );
          return (
            <li className="lesson" key={n} data-done={done} data-picked={(on && !!id && ids.has(id)) || undefined}>
              {id ? <Go href={`${to}/${id}`} inert={!!t && on}>{inside}</Go> : <div>{inside}</div>}
              {t && id && <label className="lesson-pick" inert={!on}><input type="checkbox" checked={ids.has(id)} aria-label={fill(t.choose, { title })} onChange={(e) => picking.set([id], e.target.checked)} /></label>}
            </li>
          );
        })}
      </ul>
    </>
  );
};
