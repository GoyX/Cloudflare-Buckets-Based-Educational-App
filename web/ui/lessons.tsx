"use client";
import { Name } from "@/ui/name";
import { clock } from "@/text/fill";
import { Go } from "./go";
import { Icon } from "./icon";

/**
 * The lectures of a chapter. Next.js sends a page as HTML and again as data; drawn here, that data is one short row for
 * each lecture ([title, seconds, id]) and not the whole markup, which halves the page of a course with 300 lectures.
 * The id is there only for people who may open the lecture.
 */
export type LessonRow = [title: string, seconds: number, id?: string];
export const Lessons = ({ rows, to, locked }: { rows: LessonRow[]; to: string; locked: string }) => (
  <ul className="lessons-list">
    {rows.map(([title, seconds, id], n) => {
      const inside = (
        <>
          <span className="lesson-num">{n + 1}</span>
          <span><Name>{title}</Name></span>
          <span className="lesson-end">{seconds > 0 && <span className="num">{clock(seconds)}</span>}<Icon name={id ? "play-circle" : "lock"} size="sm" />{!id && <span className="sr-only">{locked}</span>}</span>
        </>
      );
      return <li className="lesson" key={n}>{id ? <Go href={`${to}/${id}`}>{inside}</Go> : <div>{inside}</div>}</li>;
    })}
  </ul>
);
