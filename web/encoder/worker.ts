/** The encoder's own thread. It outlives every page of the admin area, and browsers do not slow it down when the tab is in the background. */
import { runJob } from "./job";
import { Sender, ask, online } from "./net";
import { type News, type Order, Stop, type ToWorker } from "./talk";

const sender = new Sender();
interface Job { order: Order; news: News; control: AbortController; shown: string }
const jobs = new Map<string, Job>();
let queued = false;
/** A few times a second is enough for a progress bar. */
const tell = (soon = false) => {
  if (queued && !soon) return;
  const go = () => { queued = false; for (const job of jobs.values()) { const text = JSON.stringify(job.news); if (text !== job.shown) { job.shown = text; postMessage({ news: job.news }); } } };
  if (soon) go(); else { queued = true; setTimeout(go, 200); }
};
const run = (job: Job) => {
  job.control = new AbortController();
  const { signal } = job.control;
  job.news = { id: job.news.id, videoId: job.news.videoId ?? job.order.videoId, step: "waiting", encoded: job.news.encoded, sent: job.news.sent };
  tell(true);
  void runJob(job.order, sender, (news) => { if (signal.aborted) return; const step = news.step !== undefined && news.step !== job.news.step; Object.assign(job.news, news); if (news.videoId) job.order.videoId = news.videoId; tell(step || !!news.videoId); }, signal)
    .catch((error) => {
      if (signal.aborted) return;
      const stop = error instanceof Stop ? error : new Stop("encode", true, { cause: error });
      console.warn("video: stopped", stop.trouble, stop.more.cause ?? "");
      Object.assign(job.news, { step: "failed", offline: false, secondsLeft: undefined, trouble: stop.trouble, max: stop.more.max, again: stop.again });
      tell(true);
    });
};
onmessage = ({ data }: MessageEvent<ToWorker>) => {
  if (data.do === "online") return online();
  if (data.do === "add") { jobs.get(data.order.id)?.control.abort(new Stop("stopped")); const job: Job = { order: data.order, news: { id: data.order.id, step: "waiting", encoded: 0, sent: 0 }, control: new AbortController(), shown: "" }; jobs.set(data.order.id, job); return run(job); }
  const job = jobs.get(data.id);
  if (!job) return;
  if (data.do === "drop") {
    job.control.abort(new Stop("stopped"));
    jobs.delete(data.id);
    if (job.order.videoId) void ask("drop", { videoId: job.order.videoId }, new AbortController().signal).catch(() => {});
  }
};
setInterval(() => postMessage({ beat: true }), 5000);
postMessage({ beat: true });
