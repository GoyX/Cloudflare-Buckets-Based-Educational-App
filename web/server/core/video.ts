/** Who may play a video. Only this answer, the qualities and the key leave the database; the files stay in R2. */
import { type Ctx, identify } from "./session";
import { c } from "./db";

const VIDEO_ID = /^[0-9a-f-]{36}$/i;
export interface Playable { qualities: string[]; keyHex: string; user: string }
const known = new Map<string, { until: number; value: { course: string; qualities: string[]; keyHex: string } | null }>();

export const playable = async (ctx: Ctx, videoId: string): Promise<{ status: 200; video: Playable } | { status: 401 | 403 }> => {
  const me = await identify(ctx);
  if (!me) return { status: 401 };
  if (!VIDEO_ID.test(videoId)) return { status: 403 };
  let entry = known.get(videoId);
  if (!entry || entry.until < Date.now()) {
    const course = await (await c("courses")).findOne({ "chapters.videos.videoId": videoId }, { projection: { chapters: { $elemMatch: { "videos.videoId": videoId } } } });
    const video = course?.chapters?.[0]?.videos.find((v) => v.videoId === videoId);
    if (known.size > 2000) known.clear();
    entry = { until: Date.now() + 30_000, value: course && video ? { course: String(course._id), qualities: video.qualities.map((q) => q.label), keyHex: video.keyHex } : null };
    known.set(videoId, entry);
  }
  // The course list is read with the session on every call, so a removed course stops at once.
  if (!entry.value || !me.courses.includes(entry.value.course)) return { status: 403 };
  return { status: 200, video: { qualities: entry.value.qualities, keyHex: entry.value.keyHex, user: me.id } };
};
