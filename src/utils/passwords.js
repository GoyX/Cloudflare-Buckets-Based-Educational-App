const bcrypt = require("bcrypt");

// Before v3 passwords were trimmed before hashing (ASVS 6.2.8 forbids altering passwords).
// New passwords are stored exactly as typed; the trimmed form is still accepted for old accounts.
const comparePassword = async (password, hash) => {
  if (await bcrypt.compare(password, hash)) return true;
  const trimmed = password.trim();
  return trimmed !== password && bcrypt.compare(trimmed, hash);
};

module.exports = { comparePassword };
