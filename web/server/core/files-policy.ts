/** The one place that decides who may see or download a course file. */
import { type Course, type FileRecord, same } from "./db";

type Locks = Pick<Course, "_id" | "documentsLocked" | "chapters">;
export type Reason = "not_found" | "not_enrolled" | "course_locked" | "section_locked" | "lecture_locked" | "document_locked";
/** The chapter and lecture a file belongs to, or null when they no longer exist. */
export const findTarget = (course: Pick<Course, "chapters">, { chapterId, videoId }: { chapterId?: unknown; videoId?: unknown }) => {
  if (!chapterId) return videoId ? null : { chapter: null, lecture: null };
  const chapter = course.chapters?.find((ch) => same(ch._id, chapterId));
  if (!chapter) return null;
  if (!videoId) return { chapter, lecture: null };
  const lecture = chapter.videos?.find((v) => same(v._id, videoId));
  return lecture ? { chapter, lecture } : null;
};
const no = (reason: Reason, visible = false) => ({ visible, downloadable: false, reason });
export const evaluate = ({ file, course, admin = false, enrolled = false }: { file: FileRecord | null; course: Locks | null; admin?: boolean; enrolled?: boolean }): { visible: boolean; downloadable: boolean; reason: Reason | null } => {
  if (!file || !course || file.status !== "ready" || !same(file.courseId, course._id)) return no("not_found");
  const target = findTarget(course, file);
  if (!target) return no("not_found");
  if (admin) return { visible: true, downloadable: true, reason: null };
  if (!enrolled) return no("not_enrolled");
  if (!file.published) return no("not_found");
  if (course.documentsLocked) return no("course_locked", true);
  if (target.chapter?.documentsLocked) return no("section_locked", true);
  if (target.lecture?.documentsLocked) return no("lecture_locked", true);
  if (file.locked) return no("document_locked", true);
  return { visible: true, downloadable: true, reason: null };
};
