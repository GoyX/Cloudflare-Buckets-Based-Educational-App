const Course = require("../models/course.js");
const { TtlCache } = require("./ttlCache.js");
const { getConfig } = require("../config");

/**
 * Public catalog reads (home page + shop) are identical for every visitor and were
 * re-queried, un-`lean()`ed, on every request - the home page even loaded the whole
 * catalog to show one course. Cached briefly; admin mutations invalidate it.
 */
const FIELDS = "_id title description price thumbnail lang hours students";
let cache = null;
const store = () => (cache = cache || new TtlCache({ ttlMs: getConfig().cache.catalogTtlMs, maxEntries: 4 }));

const latestCourse = async () => {
  const hit = store().get("latest");
  if (hit !== undefined) return hit;
  const course = (await Course.findOne({}, FIELDS).sort({ _id: -1 }).lean()) || null;
  store().set("latest", course);
  return course;
};

const allCourses = async () => {
  const hit = store().get("all");
  if (hit) return hit;
  const courses = await Course.find({}, FIELDS).sort({ _id: -1 }).lean();
  store().set("all", courses);
  return courses;
};

const invalidate = () => store().clear();
const resetForTests = () => {
  cache = null;
};

module.exports = { latestCourse, allCourses, invalidate, resetForTests };
