// One CSRF instance shared by app.js (global check) and routes.js (multipart route).
const { getConfig } = require("../config");
const { createCsrf } = require("./csrf.js");

const config = getConfig();
module.exports = createCsrf({
  secret: config.privateKey,
  isProd: config.isProd,
  baseUrl: config.baseUrl,
  exemptPrefixes: ["/api/vitals", "/csp-report"],
});
