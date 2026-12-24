/** Every kind of screen, and who sees it. Shared by the screenshots, the size report and the accessibility checks. */
const { idOf } = require("./seed.js");

const accounting = idOf("course-accounting");
const anatomy = idOf("course-anatomy");
const lecture = `/watch/${accounting}/${idOf("lecture-accounting-0-0")}`;
const pages = [
  // [name, account or null for a guest, address, preparation]
  ["guest-home", null, "/"],
  ["guest-courses", null, "/courses"],
  ["guest-course", null, `/course/${anatomy}`],
  ["guest-login", null, "/login"],
  ["guest-signup", null, "/signup"],
  ["guest-forgot", null, "/forgot-password"],
  ["guest-support", null, "/support"],
  ["guest-not-found", null, "/no-such-page"],
  ["guest-offline", null, "/offline"],
  ["new-home", "fresh", "/"],
  ["new-profile", "fresh", "/profile"],
  ["student-home", "student", "/"],
  ["student-courses", "student", "/courses"],
  ["student-course-owned", "student", `/course/${accounting}`],
  ["student-course-other", "student", `/course/${anatomy}`],
  ["student-payment", "student", `/payment/${anatomy}`],
  ["student-watch", "student", lecture],
  ["student-watch-files", "student", lecture, async (page) => page.locator("details.attachments summary").click()],
  ["student-notifications", "student", "/notifications"],
  ["student-profile", "student", "/profile"],
  ["student-settings", "student", "/profile?tab=settings"],
  ["student-password", "student", "/change-password"],
  ["student-support", "student", "/support"],
  ["admin-dashboard", "admin", "/dashboard"],
  ["admin-courses", "admin", "/admin/courses"],
  ["admin-add-course", "admin", "/admin/add-course"],
  ["admin-manage-course", "admin", `/manage/${accounting}`],
  ["admin-manage-student", "admin", "/admin/manage/1042"],
  ["admin-analytics", "admin", "/admin/analytics"],
  ["admin-analytics-course", "admin", `/admin/analytics/courses/${accounting}`],
  ["admin-analytics-students", "admin", "/admin/analytics/users"],
  ["admin-analytics-student", "admin", "/admin/analytics/users/1042"],
  ["admin-history", "admin", "/admin/analytics/history"],
  ["admin-support", "admin", "/admin/support"],
  ["admin-ticket", "admin", `/admin/support/${idOf("ticket-1")}`],
  ["super-admins", "super", "/admin/admins"],
  ["super-settings", "super", "/admin/settings"],
  ["super-security", "super", "/admin/security"],
  ["admin-analytics-lecture", "admin", `/admin/analytics/courses/${accounting}/lectures/${idOf("lecture-accounting-0-4")}`],
  ["super-manage-student", "super", "/admin/manage/1042"],
];
/** Screens only the new app has. */
const added = [
  ["guest-search", null, "/search"],
  ["guest-privacy", null, "/privacy"],
  ["admin-payments", "admin", "/admin/payments"],
  ["admin-words", "admin", "/admin/words"],
  ["admin-two-step", "admin", "/admin/two-step"],
  ["super-news", "super", "/admin/news"],
  ["super-mail", "super", "/admin/mail"],
  ["super-letters", "super", "/admin/mail/write"],
  ["super-letter", "super", `/admin/mail/write/${idOf("letter-draft")}`],
  ["super-letter-sent", "super", `/admin/mail/write/${idOf("letter-sent")}`],
  // Windows and lists, which are there only once they are opened.
  ["student-search-sheet", "student", "/courses", async (page) => { await page.waitForLoadState("networkidle"); await page.locator('a[data-stays]:visible').first().click(); await page.fill("#find", "محاسبة"); await page.locator(".finder a").first().waitFor(); }],
  ["admin-actions", "admin", `/manage/${accounting}`, async (page) => { await page.waitForLoadState("networkidle"); await page.locator("#content .menu-button").first().click(); await page.locator(".menu:popover-open").waitFor(); }],
  ["admin-question", "admin", `/manage/${accounting}`, async (page) => { await page.waitForLoadState("networkidle"); await page.locator("#content .lecture-row .menu-button").first().click(); await page.locator(".menu:popover-open .is-danger").click(); await page.locator(".window-ask[open]").waitFor(); }],
  ["super-news-window", "super", "/admin/news", async (page) => { await page.waitForLoadState("networkidle"); await page.fill("#titleAr", "تحديث"); await page.fill("#bodyAr", "أضفنا:\n- بحث أسرع"); await page.locator("main form button[type=button].btn-quiet").last().click(); await page.locator(".window-news[open]").waitFor(); }],
  ["super-health", "super", "/admin/diagnostics"],
  ["student-search", "student", "/search?q=المحاسبة"],
];
module.exports = { pages, added };
