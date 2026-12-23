/** Every address that can be opened, with real and wrong ids. What each account gets is in access.json. */
const { idOf, uuidOf } = require("../local/seed.js");

const c = { mine: idOf("course-accounting"), other: idOf("course-anatomy"), locked: idOf("course-english"), empty: idOf("course-empty"), none: idOf("nothing") };
const lecture = (key, ci, vi) => idOf(`lecture-${key}-${ci}-${vi}`);
const video = { mine: uuidOf("video-accounting-0-0"), other: uuidOf("video-anatomy-0-0") };
const file = (name) => idOf(`file-${name}`);

module.exports = {
  "/": "/", "/courses": "/courses", "/offline": "/offline", "/login": "/login", "/signup": "/signup", "/logout": "/logout", "/forgot-password": "/forgot-password",
  "/support": "/support", "/profile": "/profile", "/profile settings": "/profile?tab=settings", "/change-password": "/change-password", "/notifications": "/notifications",
  "/notifications/unread-count": "/notifications/unread-count", "notice: own": `/notifications/${idOf("notice-3")}/open`, "notice: missing": `/notifications/${c.none}/open`, "notice: malformed": "/notifications/x/open",
  "verify: wrong link": `/verify/${idOf("user-unverified")}/${"a".repeat(43)}`, "reset: wrong link": `/reset-password/student@example.test/${"a".repeat(43)}`,
  "course: owned": `/course/${c.mine}`, "course: not owned": `/course/${c.other}`, "course: no lectures": `/course/${c.empty}`, "course: missing": `/course/${c.none}`, "course: malformed": "/course/x",
  "payment: owned": `/payment/${c.mine}`, "payment: not owned": `/payment/${c.other}`, "payment: missing": `/payment/${c.none}`, "payment: malformed": "/payment/x",
  "watch: owned": `/watch/${c.mine}`, "watch: owned lecture": `/watch/${c.mine}/${lecture("accounting", 1, 0)}`, "watch: lecture of another course": `/watch/${c.mine}/${lecture("anatomy", 0, 0)}`,
  "watch: not owned": `/watch/${c.other}`, "watch: missing": `/watch/${c.none}`, "watch: malformed": "/watch/x",
  "stream master: owned": `/stream/${video.mine}/master.m3u8`, "stream master: not owned": `/stream/${video.other}/master.m3u8`, "stream list: owned": `/stream/${video.mine}/480p/playlist.m3u8`,
  "stream list: not owned": `/stream/${video.other}/480p/playlist.m3u8`, "stream list: no such quality": `/stream/${video.mine}/1080p/playlist.m3u8`, "stream key: owned": `/stream/${video.mine}/key`, "stream key: not owned": `/stream/${video.other}/key`,
  "stream segment: owned": `/stream/${video.mine}/480p/seg_000.ts`, "stream segment: not owned": `/stream/${video.other}/480p/seg_000.ts`, "stream segment: missing": `/stream/${video.mine}/480p/seg_999.ts`, "stream segment: climbs out": `/stream/${video.mine}/480p/..%2Fmaster.m3u8`,
  ...Object.fromEntries([["open", "خطة الدورة"], ["chapter", "ملخص الفصل الأول"], ["lecture", "تمارين المحاضرة 1"], ["locked file", "حلول التمارين"], ["unpublished", "مسودة غير منشورة"], ["locked lecture", "ملف المحاضرة المقفلة"], ["locked chapter", "ملف فصل مقفل"], ["locked course", "نماذج رسائل"], ["not owned", "أطلس العظام"], ["missing", "x"]]
    .flatMap(([label, name]) => [[`file info: ${label}`, `/documents/${file(name)}`], [`file: ${label}`, `/documents/${file(name)}/content`]])),
  "file: malformed": "/documents/x/content",
  "/dashboard": "/dashboard", "/admin/courses": "/admin/courses", "/admin/add-course": "/admin/add-course", "/manage": `/manage/${c.mine}`, "/manage missing": `/manage/${c.none}`, "/admin/documents": `/admin/documents/course/${c.mine}`,
  "/admin/manage student": "/admin/manage/1042", "/admin/manage missing": "/admin/manage/999999", "/admin/support": "/admin/support", "/admin/support ticket": `/admin/support/${idOf("ticket-1")}`, "/admin/support missing": `/admin/support/${c.none}`,
  "/admin/analytics": "/admin/analytics", "/admin/analytics 90 days": "/admin/analytics?days=90", "/admin/analytics course": `/admin/analytics/courses/${c.mine}`, "/admin/analytics lecture": `/admin/analytics/courses/${c.mine}/lectures/${lecture("accounting", 0, 0)}`,
  "/admin/analytics users": "/admin/analytics/users", "/admin/analytics user": "/admin/analytics/users/1042", "/admin/analytics history": "/admin/analytics/history", "/admin/analytics export": "/admin/analytics/users/1042/export",
  "/admin/admins": "/admin/admins", "/admin/settings": "/admin/settings", "/admin/security": "/admin/security",
  "/sw.js": "/sw.js", "/healthz": "/healthz", "/manifest.json": "/manifest.json", "cover: missing": `/uploads/${"a".repeat(32)}.webp`, "no such page": "/no-such-page", "no such file": "/no-such-file.png",
};
