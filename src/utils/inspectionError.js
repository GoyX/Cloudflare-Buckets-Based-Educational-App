/** What the content checks share: how they refuse a file and how they read one. */
const { HttpError } = require("./httpError.js");

const MESSAGES = {
  signature: "محتوى الملف لا يطابق امتداده",
  macros: "الملفات التي تحتوي على ماكرو أو أوامر تشغيل غير مسموح بها",
  script: "الملف يحتوي على سكربت أو أمر تشغيل. أعد حفظه عبر «طباعة إلى PDF» ثم ارفعه",
  embedded: "الملف يحتوي على ملف مضمّن من نوع غير مسموح به. أزل الملف المضمّن أو احفظه عبر «طباعة إلى PDF»",
  formula: "الملف يحتوي على صيغة قد ينفّذها برنامج الجداول. احذف الصيغة ثم ارفعه",
  corrupt: "الملف تالف أو غير مكتمل",
  encrypted: "لا يمكن فحص الملفات المحمية بكلمة مرور",
  uninspectable: "بنية الملف لا تسمح بفحصه. أعد حفظه ثم ارفعه",
  bomb: "الملف المضغوط يتجاوز حدود الفحص الآمنة",
  path: "الملف المضغوط يحتوي على مسارات غير آمنة",
  markup: "الملف النصي يحتوي على صفحة ويب أو سكربت",
  binary: "الملف ليس ملفاً نصياً",
};

const reject = (code, detail) => {
  const error = new HttpError(422, detail ? `${MESSAGES[code]} (${detail})` : MESSAGES[code]);
  error.code = code;
  error.detail = detail;
  throw error;
};

const readAt = async (handle, position, length) => {
  const buffer = Buffer.alloc(Math.max(0, length));
  let done = 0;
  while (done < buffer.length) {
    const { bytesRead } = await handle.read(buffer, done, buffer.length - done, position + done);
    if (!bytesRead) break;
    done += bytesRead;
  }
  return buffer.subarray(0, done);
};

module.exports = { reject, readAt, MESSAGES };
