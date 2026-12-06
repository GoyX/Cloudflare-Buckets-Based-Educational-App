const multer = require("multer");
const sharp = require("sharp");
const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const { getConfig } = require("../config");
const { HttpError } = require("./httpError.js");
const logger = require("./logger.js");

/**
 * Course thumbnails.
 *  - client-declared MIME is only an early filter; the bytes are decoded with sharp,
 *    so a non-image labelled image/jpeg is rejected (ASVS 5.2.2),
 *  - pixel-flood limit (ASVS 5.2.6), EXIF/GPS stripped (ASVS 14.2.8),
 *  - re-encoded to WebP: 1280w + 480w variants instead of serving 5 MB originals
 *    to render 160px cards (performance: LCP/bandwidth),
 *  - memory storage: nothing touches disk until it has been validated.
 */
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const ALLOWED_FORMATS = new Set(["jpeg", "png", "webp", "gif"]);
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_INPUT_PIXELS = 24_000_000;
const FULL_WIDTH = 1280;
const SMALL_WIDTH = 480;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: 1, fields: 2000, fieldSize: 64 * 1024, parts: 2100 },
  fileFilter: (req, file, cb) =>
    ALLOWED_MIME.has(file.mimetype)
      ? cb(null, true)
      : cb(new HttpError(400, "نوع الملف غير مدعوم. الأنواع المسموح بها: JPEG, PNG, WebP, GIF")),
});

const FILE_RE = /^[a-f0-9]{32}(-480)?\.webp$/;
const smallVariantOf = (name) => name.replace(/\.webp$/, `-${SMALL_WIDTH}.webp`);

const encode = (buffer, width) =>
  sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" })
    .rotate() // honour EXIF orientation before metadata is dropped
    .resize({ width, withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer();

/**
 * Validates + stores an uploaded thumbnail and returns the generated file name.
 * Called by the controller only AFTER all other validation passed, so rejected
 * submissions never leave files behind. Throws HttpError(400) for non-images.
 */
const saveThumbnail = async (file, requestId) => {
  try {
    const meta = await sharp(file.buffer, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
    if (!ALLOWED_FORMATS.has(meta.format)) throw new Error(`unsupported format ${meta.format}`);

    const name = `${crypto.randomBytes(16).toString("hex")}.webp`;
    const dir = getConfig().uploadDir;
    await fs.mkdir(dir, { recursive: true });
    const [full, small] = await Promise.all([encode(file.buffer, FULL_WIDTH), encode(file.buffer, SMALL_WIDTH)]);
    await Promise.all([
      fs.writeFile(path.join(dir, name), full, { flag: "wx" }),
      fs.writeFile(path.join(dir, smallVariantOf(name)), small, { flag: "wx" }),
    ]);
    return name;
  } catch (err) {
    logger.warn("upload.thumbnail_rejected", { requestId, err });
    throw new HttpError(400, "الملف المرفوع ليس صورة صالحة");
  }
};

/** Best-effort removal (course deleted / save failed). Only touches names we generated. */
const deleteThumbnail = async (name) => {
  if (typeof name !== "string" || !FILE_RE.test(name)) return; // legacy/unknown names are left alone
  const dir = getConfig().uploadDir;
  await Promise.all(
    [name, smallVariantOf(name)].map((f) =>
      fs.unlink(path.join(dir, f)).catch((err) => err.code !== "ENOENT" && logger.warn("upload.delete_failed", { file: f, err })),
    ),
  );
};

/** Template helpers: legacy thumbnails (jpg/png) fall back to a plain src. */
const thumbSrc = (name) => `/uploads/${encodeURIComponent(name || "")}`;
const thumbSrcset = (name) =>
  typeof name === "string" && /^[a-f0-9]{32}\.webp$/.test(name)
    ? `${thumbSrc(smallVariantOf(name))} ${SMALL_WIDTH}w, ${thumbSrc(name)} ${FULL_WIDTH}w`
    : "";

/** srcset/sizes attributes for generated WebP thumbnails; empty for legacy images. Safe for <%- %>: the name is regex-validated. */
const thumbAttrs = (name, sizes) => {
  const set = thumbSrcset(name);
  return set ? `srcset="${set}" sizes="${String(sizes).replace(/"/g, "")}"` : "";
};

module.exports = { thumbAttrs, upload, saveThumbnail, deleteThumbnail, thumbSrc, thumbSrcset, MAX_BYTES };
