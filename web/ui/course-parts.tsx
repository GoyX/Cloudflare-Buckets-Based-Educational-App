import { Name } from "@/ui/name";
import type { Card, LectureItem } from "@/server/core/courses";
import type { Text } from "@/text";
import { clock, count } from "@/text/fill";
import { Go } from "./go";
import { Icon } from "./icon";
import { Cover } from "./parts";

export const SIZES = "(min-width: 64rem) 22rem, (min-width: 40rem) 45vw, 100vw";
export const CourseCard = ({ card, owned, t, first }: { card: Card; owned?: boolean; t: Text; first?: boolean }) => (
  <Go href={`/course/${card.id}`} className="plate" style={{ height: "100%", alignContent: "start" }}>
    <Cover name={card.cover} sizes={SIZES} first={first}>{owned ? <span className="price"><Icon name="check" size="sm" /> {t.courses.owned}</span> : <span className="price">${card.price}</span>}</Cover>
    <div className="plate-body">
      <h2 className="plate-title"><Name>{card.title}</Name></h2>
      <ul className="chips">
        <li className="chip"><Icon name="users" size="sm" />{count(card.students, t.units.students)}</li>
        {card.hours > 0 && <li className="chip"><Icon name="clock" size="sm" />{count(card.hours, t.units.hours)}</li>}
        {card.lectures > 0 && <li className="chip"><Icon name="video" size="sm" />{count(card.lectures, t.units.lectures)}</li>}
      </ul>
      <span className="plate-go">{t.courses.view} <Icon name="arrow" flip /></span>
    </div>
  </Go>
);
export { clock as time } from "@/text/fill";
export const Lecture = ({ item, number, href, locked }: { item: LectureItem; number: number; href?: string; locked: string }) => {
  const inside = (
    <>
      <span className="lesson-num">{number}</span>
      <span><Name>{item.title}</Name></span>
      <span className="lesson-end">{item.seconds > 0 && <span className="num">{clock(item.seconds)}</span>}<Icon name={href ? "play-circle" : "lock"} size="sm" />{!href && <span className="sr-only">{locked}</span>}</span>
    </>
  );
  return <li className="lesson">{href ? <Go href={href}>{inside}</Go> : <div>{inside}</div>}</li>;
};
