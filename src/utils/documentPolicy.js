/**
 * THE authorisation policy for course documents. Every listing and every download
 * (including each revalidation while bytes are streaming) goes through evaluate().
 *
 * Order, first failure wins:
 *   1. the document exists, is finished, and its course / chapter / lecture still exist
 *   2. administrators may then access it (they manage and preview documents)
 *   3. the viewer is signed in and enrolled in THIS course
 *   4. the document is published
 *   5. locks, outermost first: course > chapter > lecture > document
 * A lock on a parent can never be undone from below.
 */
const same = (a, b) => String(a) === String(b);

const scopeOf = (doc) => (doc.videoId ? "lecture" : doc.chapterId ? "section" : "course");

/** The chapter and video a document points at, or null when either is gone. */
const findTarget = (course, { chapterId, videoId }) => {
  if (!chapterId) return videoId ? null : { chapter: null, video: null };
  const chapter = (course.chapters || []).find((c) => same(c._id, chapterId));
  if (!chapter) return null;
  if (!videoId) return { chapter, video: null };
  const video = (chapter.videos || []).find((v) => same(v._id, videoId));
  return video ? { chapter, video } : null;
};

const deny = (reason, visible = false) => ({ visible, downloadable: false, reason });

/**
 * @param {object} input
 * @param {object} input.doc     document record
 * @param {object} input.course  its course (with chapters)
 * @param {boolean} input.isAdmin
 * @param {boolean} input.isEnrolled  enrolled in input.course
 */
const evaluate = ({ doc, course, isAdmin = false, isEnrolled = false }) => {
  if (!doc || !course || doc.status !== "ready" || !same(doc.courseId, course._id)) return deny("not_found");
  const target = findTarget(course, doc);
  if (!target) return deny("not_found");
  if (isAdmin) return { visible: true, downloadable: true, reason: null };
  if (!isEnrolled) return deny("not_enrolled");
  if (!doc.published) return deny("not_found");
  if (course.documentsLocked) return deny("course_locked", true);
  if (target.chapter && target.chapter.documentsLocked) return deny("section_locked", true);
  if (target.video && target.video.documentsLocked) return deny("lecture_locked", true);
  if (doc.locked) return deny("document_locked", true);
  return { visible: true, downloadable: true, reason: null };
};

/** What students are told. Deliberately says nothing about who locked it or why. */
const REASON_TEXT = Object.freeze({
  course_locked: "ملفات الدورة مقفلة حالياً",
  section_locked: "ملفات هذا الفصل مقفلة حالياً",
  lecture_locked: "ملفات هذه المحاضرة مقفلة حالياً",
  document_locked: "هذا الملف مقفل حالياً",
  not_enrolled: "هذا الملف متاح للمشتركين في الدورة",
  not_found: "الملف غير متوفر",
});

/** Fields needed from Course to evaluate the policy (never the stream keys). */
const COURSE_POLICY_FIELDS =
  "documentsLocked chapters._id chapters.documentsLocked chapters.videos._id chapters.videos.documentsLocked";

module.exports = { evaluate, findTarget, scopeOf, REASON_TEXT, COURSE_POLICY_FIELDS };
