/**
 * One lecture from the chosen file to the finished lecture. Nothing is remembered here that would be lost with the tab: which
 * pieces exist is asked of the server, and every piece can be made again by itself.
 */
import { Refused, type Sender, ask } from "./net";
import { type Lens, type Way, copyPiece, openLens, pack } from "./picture";
import { type Plan, type Rendition, type VideoRules, ivText, renditionsOf } from "./rules";
import { type Film, fileTrouble, fingerprint, readFilm } from "./source";
import { soundFor } from "./sound";
import { type News, type Order, Stop } from "./talk";

interface Begun { done?: boolean; videoId: string; key: string; rules: VideoRules; plan: Plan | null; have: Record<string, number[]> }
/** Pieces made in one go. */
const UNIT = 5;
export type Tell = (news: Partial<News>) => void;
/** Only one lecture is encoded at a time, as fast as the computer can; the next one starts while the last pieces are still on their way. */
let turn: Promise<void> = Promise.resolve();
const myTurn = async (control: AbortSignal) => {
  const before = turn;
  let leave = () => {};
  turn = new Promise((go) => { leave = go; });
  let off = () => {};
  try { await Promise.race([before, new Promise<never>((_, no) => { const quit = () => no(control.reason); if (control.aborted) quit(); else { control.addEventListener("abort", quit, { once: true }); off = () => control.removeEventListener("abort", quit); } })]); } catch (error) { void before.then(leave); throw error; } finally { off(); }
  return leave;
};
const iv = async (key: string, label: string, n: number) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ivText(key, label, n)))).slice(0, 16);
const planOf = (film: Film, renditions: Rendition[]): Plan => {
  const ms = film.cuts.map((cut) => Math.round(cut / 1000));
  return { durations: ms.slice(1).map((to, i) => Math.max(1, to - ms[i]!)), qualities: renditions.map(({ label, width, height }) => ({ label, width, height })) };
};

export const runJob = async (order: Order, sender: Sender, tell: Tell, outer: AbortSignal): Promise<void> => {
  const end = new AbortController();
  const control = AbortSignal.any([outer, end.signal]);
  const offline = (now: boolean, signedOut = false) => tell({ offline: now, signedOut });
  let film: Film | null = null;
  let sound: ReturnType<typeof soundFor> | null = null;
  // The place in the queue is taken now, but the server hears of the lecture at once: also what is still waiting survives a
  // closed tab, and is not affected by anything that is switched off meanwhile.
  const ticket = myTurn(control);
  const leave = () => void ticket.then((go) => go(), () => {});
  ticket.catch(() => {});
  try {
    const print = await fingerprint(order.file);
    if (order.print && order.print !== print) throw new Stop("fileOther", true);
    const start = () => ask<Begun>("start", { courseId: order.courseId, chapterId: order.chapterId, title: order.title, batch: order.batch, place: order.place, file: { name: order.file.name, size: order.file.size, print } }, control, offline);
    let begun = order.videoId ? await ask<Begun>("resume", { videoId: order.videoId }, control, offline) : await start();
    if (begun.done) return tell({ step: "done", encoded: 1, sent: 1 });
    tell({ videoId: begun.videoId });
    const lock = Promise.withResolvers<void>();
    const locked = new Promise<boolean>((go) => { void navigator.locks.request(lockOf(begun.videoId), { ifAvailable: true }, (got) => { go(!!got); return got ? lock.promise : undefined; }).catch(() => go(true)); });
    try {
      if (!(await locked)) throw new Stop("elsewhere", true);
      await ticket;
      tell({ step: "preparing" });
      const made = (source: Parameters<typeof renditionsOf>[0]) => renditionsOf(source, begun.rules);
      film = await readFilm(order.file, (source) => { const all = made(source); return all !== "refused" && all.some((r) => r.copy); });
      const renditions = made(film);
      if (renditions === "refused") { await ask("drop", { videoId: begun.videoId }, control).catch(() => {}); throw new Stop("tooTall", false, { max: begun.rules.maxHeight }); }
      const plan = planOf(film, renditions);
      if (!begun.plan) begun.plan = (await ask<{ plan: Plan }>("plan", { videoId: begun.videoId, ...plan }, control, offline)).plan;
      // Cut differently than last time (another version of the app, say)? Old and new pieces do not fit together.
      if (JSON.stringify([begun.plan.durations, begun.plan.qualities.map((q) => [q.label, q.width, q.height])]) !== JSON.stringify([plan.durations, plan.qualities.map((q) => [q.label, q.width, q.height])])) throw new Stop("incomplete", false);
      sound = soundFor(film);
      await produce(film, renditions, begun, sound, order.file, sender, tell, control, end, leave);
      tell({ step: "done", encoded: 1, sent: 1, offline: false });
    } finally { lock.resolve(); }
  } catch (error) {
    if (!outer.aborted) end.abort(error);
    throw outer.aborted ? outer.reason : await fileTrouble(error, order.file);
  } finally { end.abort(new Stop("stopped")); leave(); sound?.end(); film?.input.dispose(); }
};
export const lockOf = (videoId: string) => `ohs-video-${videoId}`;

const produce = async (film: Film, renditions: Rendition[], begun: Begun, sound: ReturnType<typeof soundFor>, file: File, sender: Sender, tell: Tell, control: AbortSignal, end: AbortController, encodedAll: () => void) => {
  const count = film.cuts.length - 1;
  const total = count * renditions.length;
  const key = await crypto.subtle.importKey("raw", Uint8Array.from(begun.key.match(/../g)!, (h) => parseInt(h, 16)), "AES-CBC", false, ["encrypt"]);
  const made = new Map(renditions.map((r) => [r.label, new Set(begun.have[r.label] ?? [])]));
  const sent = new Map(renditions.map((r) => [r.label, new Set(begun.have[r.label] ?? [])]));
  const sum = (sets: typeof made) => [...sets.values()].reduce((n, set) => n + set.size, 0);
  const encoding = renditions.filter((r) => !r.copy);
  const copies = renditions.filter((r) => r.copy);
  const before = sum(sent);
  const since = performance.now();
  let broken: { error: unknown } | null = null;
  let news = () => {};
  const failed = (error: unknown) => { if (broken) return; broken = { error }; end.abort(error); news(); };
  const report = (more: Partial<News> = {}) => {
    const now = sum(sent);
    const seconds = (performance.now() - since) / 1000;
    tell({ step: "working", encoded: sum(made) / total, sent: now / total, copied: !encoding.length, ...(seconds > 5 && now - before > 5 ? { secondsLeft: ((total - now) * seconds) / (now - before) } : {}), ...more });
  };
  report();
  const send = async (label: string, n: number, video: Parameters<typeof pack>[0]) => {
    const track = await sound.of(label);
    const part = track && (await track.part(film.cuts[n]!, film.cuts[n + 1]!, n === 0, n === count - 1));
    const body = await crypto.subtle.encrypt({ name: "AES-CBC", iv: await iv(begun.key, label, n) }, key, await pack(video, part));
    control.throwIfAborted();
    made.get(label)!.add(n);
    report();
    sender.add({ videoId: begun.videoId, q: label, n, body, control, offline: (now, signedOut = false) => tell({ offline: now, signedOut }), done: () => { sent.get(label)!.add(n); report(); news(); }, failed });
  };

  const copy = async (label: string) => {
    for (let n = 0; n < count; n++) {
      if (made.get(label)!.has(n)) continue;
      await sender.room(control);
      await send(label, n, await copyPiece(film, n));
    }
  };

  let way: Way = "gpu";
  let draw = false;
  const missing = (n: number) => encoding.some((r) => !made.get(r.label)!.has(n));
  /** The next stretch with something to do, as long as a unit at most. */
  let next = 0;
  const take = (): [number, number] | null => { while (next < count && !missing(next)) next++; if (next >= count) return null; const from = next; while (next < count && next - from < UNIT && missing(next)) next++; return [from, next]; };
  const lane = async (units: () => [number, number] | null, measured?: (pace: number) => void) => {
    let lens: Lens | null = null;
    const open = async () => {
      for (;;) {
        const tried: Way = way;
        lens = await openLens(film, encoding, tried, draw).catch((error) => { if (error instanceof Stop) throw error; return null; });
        if (lens) { tell({ gpu: tried === "gpu" }); return; }
        // Both lanes may find out at the same moment, and must go down one step together, not one each.
        if (way !== tried) continue;
        if (way === "gpu") way = "cpu"; else if (way === "cpu") way = "drawn"; else throw new Stop("noEncoder");
      }
    };
    try {
      for (let unit = units(); unit; unit = units()) {
        const [from, to] = unit;
        for (let tries = 0; ; ) {
          await sender.room(control);
          if (lens && (lens as Lens).way !== way) { (lens as Lens).close(); lens = null; }
          if (!lens) await open();
          const used = lens! as Lens;
          const begunAt = performance.now();
          const packing: Promise<void>[] = [];
          try {
            const taken = new Set<string>();
            await used.run(from, to, (label, n) => !made.get(label)!.has(n), (label, n, video) => {
              const name = `${label}/${n}`;
              if (taken.has(name) || made.get(label)!.has(n)) return;
              taken.add(name);
              const work = send(label, n, video);
              work.catch(() => {});
              packing.push(work);
            }, control, () => {});
            await Promise.all(packing);
            for (let n = from; n < to; n++) if (missing(n)) throw new Error("a piece has no picture");
            measured?.((film.cuts[to]! - film.cuts[from]!) / (performance.now() - begunAt));
            break;
          } catch (error) {
            await Promise.allSettled(packing);
            used.close();
            lens = null;
            control.throwIfAborted();
            const cause = await fileTrouble(error, file);
            if (cause instanceof Stop) throw cause;
            console.warn("video: a stretch failed and is made again", { way: used.way, from, tries }, cause);
            // Twice on the graphics card, then the processor, then the slow way that copes with everything.
            if (++tries >= 2 && way === used.way) { if (way === "gpu") way = "cpu"; else if (way === "cpu") way = "drawn"; else throw new Stop("encode", true, { cause }); tries = way === "drawn" ? 0 : 1; }
          }
        }
      }
    } finally { (lens as Lens | null)?.close(); }
  };
  const encode = async () => {
    if (!encoding.length) return;
    // On a graphics card it depends on the model which is quicker: letting the encoder make the picture smaller, or drawing it
    // smaller first. Both are tried on the first stretches. The first way gives the better picture, so it wins a near tie.
    const paces: number[] = [];
    if (!film.draw && count >= UNIT * 6) for (const trial of [false, true]) {
      if (way !== "gpu") break;
      draw = trial;
      let left = true;
      await lane(() => { if (!left) return null; left = false; return take(); }, (pace) => paces.push(pace));
    }
    draw = way === "gpu" && paces.length === 2 && paces[1]! > paces[0]! * 1.3;
    await Promise.all([lane(take), lane(take)]);
  };

  for (let round = 0; ; round++) {
    next = 0;
    try {
      const works = [encode(), ...copies.map((r) => copy(r.label))];
      await Promise.all(works).catch(async (error) => { failed(error); await Promise.allSettled(works); throw error; });
      encodedAll();
      while (sum(sent) < total && !broken) await new Promise<void>((go) => { news = go; });
    } catch (error) { throw broken ? (broken as { error: unknown }).error : error; }
    if (broken) throw (broken as { error: unknown }).error;
    tell({ step: "publishing", encoded: 1, sent: 1, secondsLeft: undefined });
    try { await ask("finish", { videoId: begun.videoId }, control, (now, signedOut = false) => tell({ offline: now, signedOut })); return; } catch (error) {
      if (!(error instanceof Refused) || error.trouble !== "incomplete" || round >= 2) throw error;
      // The storage lacks something it had confirmed: make exactly that again.
      const have = error.answer.have as Record<string, number[]>;
      for (const { label } of renditions) for (const sets of [made, sent]) sets.set(label, new Set(have[label] ?? []));
      report();
    }
  }
};
