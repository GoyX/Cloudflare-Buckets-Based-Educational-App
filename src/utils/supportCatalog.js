// Pages a student can report about, and the problems that can happen on each.
// Used to build both dropdowns AND to validate what the server receives.
const PAGES = [
  {
    key: "watch",
    label: "مشاهدة الدروس (صفحة الفيديو)",
    issues: [
      { key: "video-not-playing", label: "الفيديو لا يعمل أو تظهر شاشة سوداء" },
      { key: "video-buffering", label: "الفيديو يتقطّع أو يتوقف للتحميل" },
      { key: "no-sound", label: "لا يوجد صوت" },
      { key: "quality-stuck", label: "الجودة منخفضة ولا تتغير" },
      { key: "player-missing", label: "مشغّل الفيديو لا يظهر أصلاً" },
      { key: "resume-wrong", label: "المتابعة من آخر مكان لا تعمل بشكل صحيح" },
      { key: "autonext", label: "الدرس التالي لا يبدأ تلقائياً" },
      { key: "progress-not-saved", label: "علامات الإكمال أو التقدّم لا تُحفظ" },
      { key: "kicked-out", label: "خرجت من حسابي أثناء المشاهدة" },
      { key: "lessons-missing", label: "الدروس أو الفصول لا تظهر" },
      { key: "other-watch", label: "مشكلة أخرى في صفحة الفيديو" },
    ],
  },
  {
    key: "course",
    label: "صفحة الدورة",
    issues: [
      { key: "load-error", label: "تظهر رسالة «تعذّر تحميل الكورس»" },
      { key: "cant-open-purchased", label: "اشتريت الدورة ولا أستطيع فتحها" },
      { key: "outline-wrong", label: "محتوى الدورة أو عدد الدروس غير صحيح" },
      { key: "cover-missing", label: "صورة الدورة لا تظهر" },
      { key: "price-wrong", label: "السعر المعروض غير صحيح" },
      { key: "other-course", label: "مشكلة أخرى في صفحة الدورة" },
    ],
  },
  {
    key: "payment",
    label: "الشراء والدفع",
    issues: [
      { key: "paid-not-activated", label: "دفعت ولم تُفعَّل الدورة" },
      { key: "telegram-link", label: "رابط تيليغرام لا يعمل" },
      { key: "id-problem", label: "معرّف الحساب غير صحيح أو لا يُنسخ" },
      { key: "price-differs", label: "السعر يختلف عمّا اتُّفق عليه" },
      { key: "other-payment", label: "مشكلة أخرى في الشراء" },
    ],
  },
  {
    key: "shop",
    label: "قائمة الدورات",
    issues: [
      { key: "courses-not-loading", label: "الدورات لا تظهر" },
      { key: "images-missing", label: "صور الدورات لا تظهر" },
      { key: "search-broken", label: "البحث لا يعمل" },
      { key: "other-shop", label: "مشكلة أخرى في قائمة الدورات" },
    ],
  },
  {
    key: "login",
    label: "تسجيل الدخول",
    issues: [
      { key: "cant-login", label: "كلمة المرور صحيحة ولا أستطيع الدخول" },
      { key: "not-verified", label: "حسابي غير موثّق" },
      { key: "blocked", label: "تظهر رسالة أن حسابي أو جهازي محظور" },
      { key: "device-limit", label: "سُجّل خروجي لأنني دخلت من جهاز آخر" },
      { key: "too-many-attempts", label: "تظهر رسالة «محاولات كثيرة»" },
      { key: "other-login", label: "مشكلة أخرى في تسجيل الدخول" },
    ],
  },
  {
    key: "signup",
    label: "إنشاء الحساب وتوثيق البريد",
    issues: [
      { key: "mail-not-arriving", label: "رسالة التوثيق لا تصل" },
      { key: "link-expired", label: "رابط التوثيق منتهي أو لا يعمل" },
      { key: "email-used", label: "البريد مسجّل مسبقاً ولا أعرف السبب" },
      { key: "signup-error", label: "يظهر خطأ أثناء إنشاء الحساب" },
      { key: "other-signup", label: "مشكلة أخرى في إنشاء الحساب" },
    ],
  },
  {
    key: "password",
    label: "كلمة المرور",
    issues: [
      { key: "reset-mail", label: "رسالة إعادة التعيين لا تصل" },
      { key: "reset-link", label: "رابط إعادة التعيين منتهي أو غير صالح" },
      { key: "change-failed", label: "لا أستطيع تغيير كلمة المرور" },
      { key: "other-password", label: "مشكلة أخرى في كلمة المرور" },
    ],
  },
  {
    key: "profile",
    label: "حسابي",
    issues: [
      { key: "course-missing", label: "دورتي المفعّلة لا تظهر في حسابي" },
      { key: "info-wrong", label: "بيانات حسابي غير صحيحة" },
      { key: "other-profile", label: "مشكلة أخرى في صفحة حسابي" },
    ],
  },
  {
    key: "home",
    label: "الصفحة الرئيسية",
    issues: [
      { key: "slow-home", label: "الصفحة بطيئة أو لا تفتح" },
      { key: "continue-wrong", label: "«تابع من حيث توقفت» يعرض درساً غير صحيح" },
      { key: "other-home", label: "مشكلة أخرى في الصفحة الرئيسية" },
    ],
  },
  {
    key: "general",
    label: "أخرى (مشكلة عامة)",
    issues: [
      { key: "app-slow", label: "المنصة بطيئة أو تتوقف" },
      { key: "install", label: "مشكلة في تثبيت المنصة على الهاتف" },
      { key: "suggestion", label: "اقتراح لتحسين المنصة" },
      { key: "other", label: "مشكلة أخرى" },
    ],
  },
];

const findPage = (key) => PAGES.find((p) => p.key === key) || null;
const findIssue = (pageKey, issueKey) => {
  const page = findPage(pageKey);
  return page ? page.issues.find((i) => i.key === issueKey) || null : null;
};

module.exports = { PAGES, findPage, findIssue };
