/**
 * Password policy (ASVS 6.2.1, 6.2.4, 6.2.5, 6.2.9, 6.2.11).
 * Length-based only: no composition rules (6.2.5), up to 128 chars (6.2.9), but
 * reject very common passwords and passwords built from the account's own data.
 */
const fs = require("fs");
const path = require("path");

const MIN_LENGTH = 8;
const MAX_LENGTH = 128;

let common = null;
const commonSet = () => {
  if (!common) {
    const raw = fs.readFileSync(path.join(__dirname, "..", "data", "common-passwords.txt"), "utf8");
    common = new Set(raw.split(/\r?\n/).filter((l) => l && !l.startsWith("#")));
  }
  return common;
};

/** @returns {string|null} Arabic error message, or null when acceptable. */
const checkPassword = (password, { email = "", userName = "" } = {}) => {
  if (typeof password !== "string") return "كلمة المرور غير صالحة";
  if (password.length < MIN_LENGTH) return `كلمة المرور يجب أن تكون ${MIN_LENGTH} أحرف على الأقل`;
  if (password.length > MAX_LENGTH) return `كلمة المرور يجب ألا تتجاوز ${MAX_LENGTH} حرفاً`;

  const lowered = password.toLowerCase();
  if (commonSet().has(lowered)) return "كلمة المرور شائعة جداً، اختر كلمة مرور أقوى";

  const contextWords = [String(email).split("@")[0], String(userName)]
    .map((w) => w.toLowerCase())
    .filter((w) => w.length >= 4);
  if (contextWords.some((w) => lowered.includes(w))) {
    return "كلمة المرور يجب ألا تحتوي على اسم المستخدم أو جزء من بريدك الإلكتروني";
  }
  return null;
};

module.exports = { checkPassword, MIN_LENGTH, MAX_LENGTH };
