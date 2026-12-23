/**
 * Search on the device. It compares the question with every title, which for some thousand titles takes a few
 * milliseconds, needs no library, and lets every result be explained: an exact title first, then the beginning
 * of a word, then a part, then a typing slip, then a related idea.
 */
import { near, normalise, otherLayout, split, stem } from "./words";

/** course: [id, title, owned] · chapter: [course, title] · lecture: [chapter, id, title, seconds, state] · file: [course, chapter|-1, lecture id|"", id|"", title, ext] · idea: words that mean the same */
export interface IndexData { v: string; courses: [string, string, 0 | 1][]; chapters: [number, string][]; lectures: [number, string, string, number, 0 | 1 | 2][]; files: [number, number, string, string, string, string][]; ideas: string[][] }
export type Kind = "course" | "chapter" | "lecture" | "file" | "place";
export interface Entry { kind: Kind; key: string; title: string; where: string; href: string; owned: boolean; seconds?: number; ext?: string; locked?: boolean; state?: 0 | 1 | 2 }
export interface Hit extends Entry { score: number; /** the idea that led here, when no word matched */ related?: string }
interface Row { entry: Entry; words: string[]; stems: string[]; around: string[]; plain: string; ideas: number[] }
export interface Index { rows: Row[]; ideas: { words: string[][]; label: string[] }[] }

const has = (words: string[], phrase: string[]) => phrase.length > 0 && phrase.every((p) => words.includes(p));
export const build = (data: IndexData, places: Entry[] = []): Index => {
  const ideas = data.ideas.map((group) => ({ label: group, words: group.map((w) => split(w).map(stem)) }));
  const row = (entry: Entry): Row => {
    const words = split(entry.title);
    const stems = words.map(stem);
    const around = split(entry.where).map(stem);
    return { entry, words, stems, around, plain: words.join(" "), ideas: ideas.flatMap((idea, i) => (idea.words.some((phrase) => has(stems, phrase)) ? [i] : [])) };
  };
  const course = (i: number) => data.courses[i]!;
  return {
    ideas,
    rows: [
      ...data.courses.map(([id, title, owned]) => row({ kind: "course", key: id, title, where: "", href: `/course/${id}`, owned: !!owned })),
      ...data.chapters.map(([c, title], i) => row({ kind: "chapter", key: `c${i}`, title, where: course(c)[1], href: `/course/${course(c)[0]}`, owned: !!course(c)[2] })),
      ...data.lectures.map(([ch, id, title, seconds, state]) => { const [c, chapter] = data.chapters[ch]!; const [courseId, name, owned] = course(c); return row({ kind: "lecture", key: id, title, where: `${name} · ${chapter}`, href: owned ? `/watch/${courseId}/${id}` : `/course/${courseId}`, owned: !!owned, seconds, state }); }),
      ...data.files.map(([c, ch, lecture, id, title, ext], i) => row({ kind: "file", key: id || `f${i}`, title, where: `${course(c)[1]}${ch >= 0 ? ` · ${data.chapters[ch]![1]}` : ""}`, href: lecture ? `/watch/${course(c)[0]}/${lecture}#files` : `/course/${course(c)[0]}#files`, owned: true, ext, locked: !id })),
      ...places.map(row),
    ],
  };
};

/** How well one asked word meets one written word. */
const meet = (asked: string, askedStem: string, word: string, wordStem: string) => {
  if (word === asked) return 10;
  if (wordStem === askedStem) return 8;
  if (word.startsWith(asked) || (askedStem.length > 1 && wordStem.startsWith(askedStem))) return 5 + 2 * (asked.length / word.length);
  if (asked.length >= 3 && word.includes(asked)) return 3;
  if (askedStem.length >= 4 && (near(askedStem, wordStem, askedStem.length >= 7 ? 2 : 1) || (wordStem.length > askedStem.length && near(askedStem, wordStem.slice(0, askedStem.length), 1)))) return 2;
  return 0;
};
const ask = (index: Index, question: string): Hit[] => {
  const asked = split(question);
  if (!asked.length) return [];
  const stems = asked.map(stem);
  const plain = asked.join(" ");
  const wanted = index.ideas.flatMap((idea, i) => { const at = idea.words.findIndex((phrase) => has(stems, phrase) || (stems.length === 1 && stems[0]!.length >= 3 && phrase.length === 1 && phrase[0]!.startsWith(stems[0]!))); return at < 0 ? [] : [{ i, label: idea.label[at]! }]; });
  const hits: Hit[] = [];
  for (const row of index.rows) {
    let score = 0;
    let missing = 0;
    let inTitle = 0;
    for (let q = 0; q < asked.length; q++) {
      let best = 0;
      for (let w = 0; w < row.words.length && best < 10; w++) best = Math.max(best, meet(asked[q]!, stems[q]!, row.words[w]!, row.stems[w]!));
      if (best) inTitle++;
      else if (row.around.some((w) => w === stems[q] || (stems[q]!.length > 2 && w.startsWith(stems[q]!)))) best = 1.5;
      if (!best) missing++;
      score += best;
    }
    const { entry } = row;
    if (missing === 0 && inTitle > 0) {
      score = (score / asked.length) * 10;
      if (row.plain === plain) score += 100; else if (row.plain.startsWith(plain)) score += 40; else if (asked.length > 1 && row.plain.includes(plain)) score += 25;
    } else if (inTitle > 0 && asked.length > 2 && missing === 1) score = (score / asked.length) * 5; // one word of several is not there
    else {
      const idea = wanted.find((x) => row.ideas.includes(x.i));
      if (!idea) continue;
      hits.push({ ...entry, score: 5 + (entry.owned ? 2 : 0), related: idea.label });
      continue;
    }
    // A student's own course, and what is begun but not finished, come before the same words elsewhere.
    hits.push({ ...entry, score: score + (entry.owned ? 6 : 0) + (entry.state === 1 ? 3 : 0) + (entry.kind === "course" ? 2 : 0) });
  }
  // Same score: the order of the course, always the same.
  return hits.sort((a, b) => b.score - a.score);
};
export interface Answer { hits: Hit[]; /** the question as it was understood, when it was typed with the wrong keyboard */ instead?: string }
export const find = (index: Index, question: string): Answer => {
  const hits = ask(index, question);
  if (hits.length || normalise(question).length < 2) return { hits };
  const instead = otherLayout(question.trim());
  const other = ask(index, instead).filter((h) => h.score >= 50 || h.related);
  return other.length ? { hits: other, instead } : { hits };
};

/** Which parts of a title to mark: the words that met the question. */
export const marks = (title: string, question: string): { text: string; hit: boolean }[] => {
  const asked = split(question).map((q) => [q, stem(q)] as const);
  return title.split(/(\s+)/).filter(Boolean).map((text) => ({ text, hit: !!text.trim() && split(text).some((w) => asked.some(([q, s]) => meet(q, s, w, stem(w)) >= 2)) }));
};
