/**
 * How written words are made comparable. The index and the question go through exactly this, or they would not
 * meet. The original text is always kept next to it for showing and for exact matches.
 */
const LETTERS: Record<string, string> = { أ: "ا", إ: "ا", آ: "ا", ٱ: "ا", ى: "ي", ئ: "ي", ی: "ي", ؤ: "و", ة: "ه", ک: "ك", گ: "ك", ڤ: "ف", پ: "ب", چ: "ج", ء: "" };
export const normalise = (text: string) =>
  text.normalize("NFKC").toLowerCase()
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/[أإآٱىئیؤةکگڤپچء]/g, (ch) => LETTERS[ch]!)
    .normalize("NFD").replace(/[\u0300-\u036f\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640\u200b-\u200f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export const split = (text: string) => { const plain = normalise(text); return plain ? plain.split(" ") : []; };

const ARABIC = /^[\u0600-\u06ff]+$/;
const FRONT = ["وال", "بال", "كال", "فال", "ولل", "ال", "لل"];
const BACK = ["يات", "ات", "ون", "ين", "ان", "يه", "ها", "ه", "ي"];
/**
 * The word without its article and common endings, never shorter than three letters: "والقلب" and "قلبي" both give "قلب".
 * A single "و", "ب", "ل" or "ف" stays: far more words begin with one ("بكتيريا", "فيتامين", "وراثة") than are written after one.
 */
export const stem = (word: string) => {
  if (!ARABIC.test(word)) return word.length > 4 ? word.replace(/(ies|es|s)$/, (end) => (end === "ies" ? "y" : "")) : word;
  const front = FRONT.find((p) => word.startsWith(p) && word.length - p.length >= 3) ?? "";
  let rest = word.slice(front.length);
  // "التهاب" begins with the same letters as the article: with one or two of them, both give the same.
  if (front.endsWith("ال") && rest.startsWith("ال") && rest.length >= 5) rest = rest.slice(2);
  const back = BACK.find((s) => rest.endsWith(s) && rest.length - s.length >= 3) ?? "";
  return rest.slice(0, rest.length - back.length);
};

/** What the same keys write in the other keyboard layout: "rgf" is "قلب" typed with English switched on. */
const EN = "`qwertyuiop[]asdfghjkl;'zxcvbnm,./";
const AR = ["ذ", "ض", "ص", "ث", "ق", "ف", "غ", "ع", "ه", "خ", "ح", "ج", "د", "ش", "س", "ي", "ب", "ل", "ا", "ت", "ن", "م", "ك", "ط", "ئ", "ء", "ؤ", "ر", "لا", "ى", "ة", "و", "ز", "ظ"];
export const otherLayout = (text: string) => {
  if (/[\u0600-\u06ff]/.test(text)) return text.replace(/لا|./g, (ch) => { const i = AR.indexOf(ch); return i < 0 ? ch : EN[i]!; });
  return text.toLowerCase().replace(/./g, (ch) => { const i = EN.indexOf(ch); return i < 0 ? ch : AR[i]!; });
};

/** Is `b` at most `max` slips (missing, extra, wrong or swapped letters) away from `a`? */
export const near = (a: string, b: string, max: number) => {
  if (Math.abs(a.length - b.length) > max) return false;
  let before: number[] = [];
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      let cost = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, before[j - 2]! + 1);
      next.push(cost);
      least = Math.min(least, cost);
    }
    if (least > max) return false;
    before = row;
    row = next;
  }
  return row[b.length]! <= max;
};

/** Words a question may contain without being about them: "ما هو", "شلون", "شرح", "how to". They only count when a title has them. */
const FILLERS = new Set(split("ما ماذا هو هي هل كيف كيفية شلون شنو شنهو ازاي ايه ايش وش وين فين اين لماذا ليش ليه عن في من على الى مع او اريد ابي ابغى عايز عاوز بدي اتعلم تعلم يعني معنى اشرح اشرحلي احفظ ادرس افهم اراجع شرح درس محاضرة محاضرات دورة كورس فيديو موضوع the a an of to in on for about how what is are do i learn course lesson lecture video"));
export const isFiller = (word: string) => FILLERS.has(word) || (word.startsWith("ال") && FILLERS.has(word.slice(2)));

/** Letters that sound alike and are often written for each other: "العضام" for "العظام". */
const SOUNDS: Record<string, string> = { ظ: "ض", ص: "س", ث: "س", ط: "ت", ذ: "ز", غ: "ق" };
export const sound = (word: string) => word.replace(/[ظصثطذغ]/g, (ch) => SOUNDS[ch]!);

/**
 * A foreign word by its consonants, the same from either alphabet: "سالمونيلا" and "salmonella" both give "slmnl",
 * "بايثون" and "python" both "btn". Arabic writes the vowels of such words in many ways, or not at all.
 */
const HEARD: Record<string, string> = { ب: "b", ت: "t", ط: "t", ث: "t", ج: "k", ق: "k", ك: "k", غ: "k", خ: "k", د: "d", ض: "d", ذ: "d", ر: "r", ز: "s", ظ: "s", س: "s", ص: "s", ش: "s", ف: "f", ل: "l", م: "m", ن: "n", b: "b", p: "b", t: "t", c: "k", k: "k", q: "k", g: "k", j: "k", d: "d", r: "r", s: "s", z: "s", f: "f", v: "f", l: "l", m: "m", n: "n" };
export const consonants = (word: string) =>
  (ARABIC.test(word) ? word : word.replace(/ph/g, "f").replace(/sh/g, "s").replace(/ch/g, "k").replace(/c(?=[eiy])/g, "s").replace(/x/g, "ks"))
    .replace(/./gu, (ch) => HEARD[ch] ?? "").replace(/(.)\1+/g, "$1");
export const isArabic = (word: string) => ARABIC.test(word);
