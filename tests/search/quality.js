/**
 * How well search finds things: catalogue.txt and questions.txt are the material (the owner reviews them), and
 * the numbers below may never get worse.   node tests/search/quality.js          a table and every miss
 * It also fails a release: `npm run test:search` runs it with limits.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { performance } = require("perf_hooks");
const esbuild = require("../../web/node_modules/esbuild");

const load = (name) => {
  const { outputFiles } = esbuild.buildSync({ entryPoints: [path.join(__dirname, "../../web/search", name)], bundle: true, format: "cjs", write: false });
  const made = { exports: {} };
  new Function("module", "exports", outputFiles[0].text)(made, made.exports);
  return made.exports;
};
const { build, find } = load("engine.ts");
const { MEDICAL, groupsOf } = load("medical.ts");

/** The titles this app really has are medical; the second set keeps search good for any other subject. */
const lines = (name) => fs.readFileSync(path.join(__dirname, name), "utf8").split("\n").filter((l) => l.trim() && !l.startsWith("# "));
const readCatalogue = (set) => {
  const data = { v: "", courses: [], chapters: [], lectures: [], files: [], ideas: [] };
  for (const line of lines(`${set}catalogue.txt`)) {
    const [, first, rest] = /^(\S+) (.+)$/.exec(line);
    if (first === "=") { const [, key, title] = /^(\S+) (.+)$/.exec(rest); data.courses.push([key, title, 1]); }
    else if (first === "-") data.chapters.push([data.courses.length - 1, rest]);
    else if (first === "*") { const [, key, title] = /^(\S+) (.+)$/.exec(rest); data.files.push([data.courses.length - 1, -1, "", key, title, "pdf"]); }
    else if (first === "~") data.ideas.push(rest.split("،").map((w) => w.trim()));
    else data.lectures.push([data.chapters.length - 1, first, rest, 600, 0]);
  }
  // The list an admin adds on "Search words" with one button.
  if (set) data.ideas.push(...groupsOf(MEDICAL));
  return data;
};
const readQuestions = (set) => lines(`${set}questions.txt`).map((line) => { const [kind, asked, wanted] = line.split("|").map((part) => part.trim()); return { kind, asked, wanted: wanted ? wanted.split(/\s+/) : [] }; });

const measure = (set) => {
  const data = readCatalogue(set), questions = readQuestions(set);
  const index = build(data);
  // A chapter is a right answer too when what was meant is in it.
  const holds = (key, wanted) => /^c\d+$/.test(key) && data.lectures.some(([chapter, id]) => `c${chapter}` === key && wanted.includes(id));
  return questions.map((q) => {
    const top = find(index, q.asked).hits.slice(0, 10).map((h) => h.key);
    const found = q.wanted.filter((key) => top.includes(key)).length;
    const first = top.findIndex((key) => q.wanted.includes(key) || holds(key, q.wanted));
    return { ...q, top, recall: q.wanted.length ? found / q.wanted.length : top.length ? 0 : 1, mrr: q.wanted.length ? (first < 0 ? 0 : 1 / (first + 1)) : top.length ? 0 : 1 };
  });
};
const mean = (rows, key) => rows.reduce((sum, r) => sum + r[key], 0) / rows.length;
const summary = (rows) => ({ questions: rows.length, "recall@10": +mean(rows, "recall").toFixed(3), MRR: +mean(rows, "mrr").toFixed(3), "nothing found": rows.filter((r) => r.wanted.length && !r.top.length).length });

const SETS = { medical: "medical/", "other subjects": "" };
if (!process.env.NODE_TEST_CONTEXT) {
  for (const [name, set] of Object.entries(SETS)) {
    const rows = measure(set);
    console.log(`\n${name}`);
    console.table(Object.fromEntries([...new Set(rows.map((r) => r.kind)), "all"].map((kind) => [kind, summary(kind === "all" ? rows : rows.filter((r) => r.kind === kind))])));
    for (const r of rows) if (r.recall < 1 || r.mrr < 1) console.log(`${r.kind} | ${r.asked} | wanted ${r.wanted.join(" ") || "nothing"} | got ${r.top.slice(0, 6).join(" ") || "nothing"}`);
  }
} else {
  const LEAST = { "recall@10": 0.98, MRR: 0.95, "nothing found": 2 };
  for (const [name, set] of Object.entries(SETS)) test(`search finds what students mean: ${name}`, () => {
    const all = summary(measure(set));
    assert.ok(all.questions >= 150);
    assert.ok(all["recall@10"] >= LEAST["recall@10"] && all.MRR >= LEAST.MRR && all["nothing found"] <= LEAST["nothing found"], JSON.stringify(all));
  });
  test("an answer for 6,000 titles takes a few milliseconds, so a slow phone stays under 50", () => {
    const data = readCatalogue("");
    const [chapters, lectures] = [data.chapters, data.lectures];
    for (let copy = 1; data.lectures.length < 6000; copy++) data.lectures = data.lectures.concat(lectures.map(([ch, id, title, ...rest]) => [ch, `${id}-${copy}`, `${title} ${copy}`, ...rest]));
    assert.ok(chapters.length);
    const index = build(data);
    const typed = readQuestions("").flatMap(({ asked }) => Array.from({ length: Math.min(asked.length, 6) }, (_, i) => asked.slice(0, i + 1)));
    const times = typed.map((text) => { const from = performance.now(); find(index, text); return performance.now() - from; }).sort((a, b) => a - b);
    const p95 = times[Math.floor(times.length * 0.95)];
    console.log(`# ${typed.length} keystrokes over ${index.rows.length} titles: middle ${times[times.length >> 1].toFixed(1)} ms, p95 ${p95.toFixed(1)} ms`);
    assert.ok(p95 < 25, `${p95} ms`);
  });
}
