const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { setup } = require("./helpers/harness.js");

const env = setup();
const S = (p) => require(path.join(env.src, p));

test("config: production refuses unsafe or missing values; test mode only warns", () => {
  const { loadConfig } = S("config");
  assert.throws(() => loadConfig({ NODE_ENV: "production" }), /Invalid configuration/);
  assert.throws(() => loadConfig({ NODE_ENV: "production", MONGO_URI: "m", PRIVATE_KEY: "short", BASE_URL: "https://x.io", R2_ACCOUNT_ID: "a", R2_ACCESS_KEY_ID: "a", R2_SECRET_ACCESS_KEY: "a", R2_BUCKET: "a", RESEND_API_KEY: "r" }), /PRIVATE_KEY/);
  assert.throws(() => loadConfig({ NODE_ENV: "production", MONGO_URI: "m", PRIVATE_KEY: "k".repeat(40), BASE_URL: "http://x.io", R2_ACCOUNT_ID: "a", R2_ACCESS_KEY_ID: "a", R2_SECRET_ACCESS_KEY: "a", R2_BUCKET: "a", RESEND_API_KEY: "r" }), /BASE_URL/);
  const ok = loadConfig({ NODE_ENV: "production", MONGO_URI: "m", PRIVATE_KEY: "k".repeat(40), BASE_URL: "https://x.io", R2_ACCOUNT_ID: "a", R2_ACCESS_KEY_ID: "a", R2_SECRET_ACCESS_KEY: "a", R2_BUCKET: "a", RESEND_API_KEY: "r" });
  assert.equal(ok.isProd, true);
  assert.equal(ok.r2.endpoint, "https://a.r2.cloudflarestorage.com");
  assert.ok(Object.isFrozen(ok));
  assert.equal(loadConfig({ NODE_ENV: "test" }).warnings.length > 0, true);
  assert.equal(loadConfig({ TRUST_PROXY: "2" }).trustProxy, 2);
});

test("tokens: 256-bit CSPRNG tokens, constant-time compare, bounded integers", () => {
  const { randomToken, safeEqual, sha256Hex, randomInt } = S("utils/tokens.js");
  const seen = new Set(Array.from({ length: 500 }, () => randomToken()));
  assert.equal(seen.size, 500);
  assert.match([...seen][0], /^[A-Za-z0-9_-]{43}$/);
  assert.equal(safeEqual("abc", "abc"), true);
  assert.equal(safeEqual("abc", "abd"), false);
  assert.equal(safeEqual("a", "a-much-longer-value"), false);
  assert.equal(sha256Hex("x"), crypto.createHash("sha256").update("x").digest("hex"));
  for (let i = 0; i < 2000; i++) { const n = randomInt(100000, 999999); assert.ok(n >= 100000 && n <= 999999); }
});

test("password policy: length, common passwords, personal data, no composition rules", () => {
  const { checkPassword } = S("utils/passwordPolicy.js");
  assert.ok(checkPassword("short"));
  assert.ok(checkPassword("x".repeat(129)));
  assert.ok(checkPassword("password1"), "common");
  assert.ok(checkPassword("12345678"), "common");
  assert.ok(checkPassword("my-name-is-mustafa-1", { userName: "Mustafa" }));
  assert.ok(checkPassword("zz-mustafa.hashim-zz", { email: "mustafa.hashim@x.com" }));
  assert.equal(checkPassword("correct horse battery staple"), null, "passphrases with spaces are fine");
  assert.equal(checkPassword("aaaaaaaaaaaaaaaaaaaaZ"), null, "no arbitrary composition rules (ASVS 6.2.5)");
  assert.equal(checkPassword("كلمة-مرور-طويلة-وآمنة-١٢٣"), null, "unicode accepted");
});

test("logger: redacts secrets at any depth and encodes newlines (no log injection)", () => {
  const { createLogger, redact } = S("utils/logger.js");
  const lines = [];
  const log = createLogger({ level: "info", write: (l) => lines.push(l) });
  log.info("evt", { password: "p", nested: { token: "t", keyHex: "k", ok: 1 }, header: { cookie: "c", authorization: "a" }, text: "a\nFAKE LOG LINE" });
  const rec = JSON.parse(lines[0]);
  assert.equal(lines.length, 1, "newline in a value must not create a second log line");
  assert.deepEqual([rec.password, rec.nested.token, rec.nested.keyHex, rec.header.cookie, rec.header.authorization], Array(5).fill("[redacted]"));
  assert.equal(rec.nested.ok, 1);
  createLogger({ level: "warn", write: (l) => lines.push(l) }).info("quiet");
  assert.equal(lines.length, 1);
  assert.equal(redact({ a: { b: { c: { d: { e: 1 } } } } }).a.b.c.d, "[truncated]");
});

test("ttl cache: expiry, bounded size, disabled when ttl=0", () => {
  const { TtlCache } = S("utils/ttlCache.js");
  let now = 1000;
  const c = new TtlCache({ ttlMs: 100, maxEntries: 2, now: () => now });
  c.set("a", 1); c.set("b", 2); c.set("c", 3);
  assert.equal(c.get("a"), undefined, "oldest evicted");
  assert.equal(c.get("c"), 3);
  now += 101;
  assert.equal(c.get("c"), undefined, "expired");
  const off = new TtlCache({ ttlMs: 0 }); off.set("x", 1);
  assert.equal(off.get("x"), undefined);
});

test("CSRF tokens bind to the cookie value and cannot be forged", () => {
  const { createCsrf } = S("middleware/csrf.js");
  const a = createCsrf({ secret: "s".repeat(40), isProd: true, baseUrl: "https://x.io" });
  const b = createCsrf({ secret: "t".repeat(40), isProd: true, baseUrl: "https://x.io" });
  assert.equal(a.cookieName, "__Host-csrf");
  assert.notEqual(a.tokenFor("cookie1"), a.tokenFor("cookie2"));
  assert.notEqual(a.tokenFor("cookie1"), b.tokenFor("cookie1"), "depends on the server secret");
  assert.equal(createCsrf({ secret: "s", isProd: false, baseUrl: "http://l" }).cookieName, "csrf");
});

test("sanitizer rejects operator and prototype keys, allows normal data", () => {
  const { hasForbiddenKey } = S("middleware/sanitize.js");
  assert.equal(hasForbiddenKey({ email: "a@b.c" }), false);
  assert.equal(hasForbiddenKey({ email: { $ne: null } }), true);
  assert.equal(hasForbiddenKey(JSON.parse('{"__proto__":{"x":1}}')), true);
  assert.equal(hasForbiddenKey({ a: [{ b: { $where: "1" } }] }), true);
});

test("web-vitals path normalisation removes identifiers and tokens", () => {
  const { normalizeMetricPath } = S("app.js");
  assert.equal(normalizeMetricPath("/course/64b7f0c2a1b2c3d4e5f60718"), "/course/:id");
  assert.equal(normalizeMetricPath("/watch/64b7f0c2a1b2c3d4e5f60718/64b7f0c2a1b2c3d4e5f60719"), "/watch/:id/:id");
  assert.equal(normalizeMetricPath("/reset-password/" + "A".repeat(43)), "/reset-password/:token");
  assert.equal(normalizeMetricPath("/admin/manage/100001"), "/admin/manage/:n");
  assert.equal(normalizeMetricPath("/verify/" + "Ab1".repeat(14) + "Z"), "/verify/:token");
  assert.equal(normalizeMetricPath("/some/" + "a1B2".repeat(11)), "/some/:token");
  assert.equal(normalizeMetricPath("javascript:alert(1)"), "other");
  assert.equal(normalizeMetricPath("/" + "a".repeat(500)), "other");
});

test("safeBack only allows same-site paths", () => {
  const { safeBack } = S("utils/respond.js");
  assert.equal(safeBack("https://evil.example/x"), "/");
  assert.equal(safeBack("//evil.example/x"), "/");
  assert.equal(safeBack("javascript:alert(1)"), "/");
  assert.equal(safeBack("http://localhost/courses?a=1"), "/courses?a=1");
  assert.equal(safeBack("/profile"), "/profile");
  assert.equal(safeBack(undefined, "/x"), "/x");
});

test("thumbnail helpers: srcset only for generated webp, legacy names stay plain", () => {
  const { thumbSrc, thumbSrcset } = S("utils/storageEngine.js");
  const n = "a".repeat(32) + ".webp";
  assert.match(thumbSrcset(n), /-480\.webp 480w, .*\.webp 1280w/);
  assert.equal(thumbSrcset("legacy-photo.jpg"), "");
  assert.equal(thumbSrc("../../etc/passwd"), "/uploads/..%2F..%2Fetc%2Fpasswd");
});

test("vendored assets (player, jQuery, fonts): pinned, complete, tamper-evident, self-contained", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(env.src, "..", "package.json"), "utf8"));
  const check = (dir, name, version) => {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "MANIFEST.json"), "utf8"));
    if (version) assert.equal(manifest.version, version, `${name}: package.json pins the vendored version`);
    assert.ok(Object.keys(manifest.files).length > 0);
    for (const [rel, hash] of Object.entries(manifest.files)) {
      const buf = fs.readFileSync(path.join(dir, rel));
      assert.equal(crypto.createHash("sha256").update(buf).digest("hex"), hash, `${name}/${rel} modified`);
      if (rel.endsWith(".js")) assert.doesNotMatch(buf.toString("utf8"), /import\(\s*["']https?:|importScripts\(/, `${name}/${rel} loads remote code`);
    }
    return manifest;
  };
  const pub = path.join(env.src, "public");
  const player = check(path.join(pub, "js", "vendor", "videojs"), "videojs", pkg.dependencies["@videojs/cdn"]);
  for (const entry of ["video.js", "media/hlsjs-video.js", "global.css"]) assert.ok(player.files[entry], entry);
  assert.match(pkg.dependencies["@videojs/cdn"], /^\d+\.\d+\.\d+$/, "exact version, not a range");
  check(path.join(pub, "js", "vendor", "jquery"), "jquery", pkg.dependencies.jquery);
  const fonts = check(path.join(pub, "fonts"), "fonts");
  const css = fs.readFileSync(path.join(pub, "css", "fonts.css"), "utf8");
  assert.doesNotMatch(css, /https?:\/\//, "fonts.css has no remote URL");
  for (const m of css.matchAll(/url\(\/fonts\/([^)]+)\)/g)) assert.ok(fonts.files[m[1]], `${m[1]} shipped`);
});

test("no leftover references to removed/insecure things in source", () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? (["node_modules", "vendor"].includes(e.name) ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]);
  const files = walk(env.src).filter((f) => /\.(js|ejs)$/.test(f) && !/flyonui\.js$|config[\\/]index\.js$/.test(f));
  const bad = [/Math\.random\(\)/, /smtp-test\.route/, /require\("morgan"\)/, /fonts\.googleapis/, /code\.jquery\.com/, /cdn\.jsdelivr\.net/];
  for (const f of files) {
    const t = fs.readFileSync(f, "utf8");
    for (const re of bad) {
      const securityRelevant = /[\\/](controllers|middleware)[\\/]|utils[\\/](tokens|sessionManager|jwt|nodemailer)\.js$/.test(f);
      if (re.source.startsWith("Math") && !securityRelevant) continue; // e.g. retry jitter is not a secret
      if (re.source.startsWith("console") && f.includes(`${path.sep}public${path.sep}`)) continue; // browser code may log
      if (re.test(t)) assert.fail(`${path.relative(env.src, f)} matches ${re}`);
    }
  }
});
