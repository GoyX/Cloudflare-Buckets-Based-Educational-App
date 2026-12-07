const helmet = require("helmet");

/**
 * Browser security headers (ASVS 3.4.1-3.4.6, 3.4.8, 13.4.6).
 *
 * CSP notes
 *  - script-src is 'self' only: there are no inline scripts and no third-party script
 *    origins (the video player is self-hosted from the pinned @videojs/cdn package).
 *  - style-src keeps 'unsafe-inline' because the Video.js player and FlyonUI apply
 *    inline styles at runtime (the Video.js CSP guide requires it). Script injection,
 *    the dangerous half, stays blocked.
 *  - blob: for media/worker is required by hls.js (MSE + transmux worker).
 *  - connect-src includes the R2 origin: admins PUT encoded video straight to R2
 *    through presigned URLs.
 *  - no third-party origins at all: fonts, player and jQuery are self-hosted (scripts/copy-vendor-assets.js).
 */
const buildCsp = (config) => {
  const r2Origin = config.r2.endpoint ? new URL(config.r2.endpoint).origin : null;
  // Optional CDN for HLS segments: hls.js fetches them with XHR/fetch.
  const cdnOrigin = config.r2.publicBaseUrl ? new URL(config.r2.publicBaseUrl).origin : null;
  const directives = {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'"],
    scriptSrcAttr: ["'none'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    fontSrc: ["'self'", "data:"],
    imgSrc: ["'self'", "data:", "blob:"],
    mediaSrc: ["'self'", "blob:"],
    connectSrc: ["'self'", ...(r2Origin ? [r2Origin] : []), ...(cdnOrigin ? [cdnOrigin] : [])],
    workerSrc: ["'self'", "blob:"],
    manifestSrc: ["'self'"],
    frameSrc: ["'none'"],
    frameAncestors: ["'none'"],
    objectSrc: ["'none'"],
    baseUri: ["'none'"],
    formAction: ["'self'"],
    reportUri: ["/csp-report"],
  };
  if (config.isProd) directives.upgradeInsecureRequests = [];
  return directives;
};

const PERMISSIONS_POLICY = [
  "accelerometer=()",
  "camera=()",
  "geolocation=()",
  "gyroscope=()",
  "magnetometer=()",
  "microphone=()",
  "payment=()",
  "usb=()",
  "fullscreen=(self)",
  "picture-in-picture=(self)",
].join(", ");

const securityHeaders = (config) => {
  const helmetMw = helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      reportOnly: config.security.cspReportOnly,
      directives: buildCsp(config),
    },
    hsts: config.isProd
      ? { maxAge: 31536000, includeSubDomains: config.security.hstsIncludeSubDomains }
      : false,
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    crossOriginOpenerPolicy: { policy: "same-origin" },
    crossOriginResourcePolicy: { policy: "same-origin" },
    crossOriginEmbedderPolicy: false, // would block the cross-origin icon CSS
    frameguard: { action: "deny" },
  });

  return (req, res, next) => {
    res.setHeader("Permissions-Policy", PERMISSIONS_POLICY);
    helmetMw(req, res, next);
  };
};

/** Pages that carry secrets in the URL or personal data must never be stored or leak the URL. */
const noStore = (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  next();
};

/** Dynamic HTML is per-user: browsers may reuse it only after revalidation. */
const privateNoCache = (req, res, next) => {
  if (!res.getHeader("Cache-Control")) res.setHeader("Cache-Control", "private, no-cache");
  next();
};

module.exports = { securityHeaders, buildCsp, noStore, privateNoCache, PERMISSIONS_POLICY };
