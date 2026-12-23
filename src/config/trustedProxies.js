const net = require("net");

/**
 * Which addresses in X-Forwarded-For may be skipped to find the visitor.
 * Render puts two hops in front of the app: Cloudflare, then an internal 10.x proxy.
 * Cloudflare's list: https://www.cloudflare.com/ips (read through its API, 2026-12-23).
 */
const PRIVATE = ["127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "::1/128", "fc00::/7", "fe80::/10"];
const CLOUDFLARE = [
  "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18",
  "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17",
  "162.158.0.0/15", "104.16.0.0/13", "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
  "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32", "2405:8100::/32",
  "2a06:98c0::/29", "2c0f:f248::/32",
];
// The socket itself, the internal proxy, Cloudflare. The limit matters: visitors can come FROM a
// Cloudflare address (WARP, a Worker), and what such a visitor claims must not be believed.
const MAX_HOPS = 3;

const known = new net.BlockList();
for (const range of [...PRIVATE, ...CLOUDFLARE]) {
  const [address, bits] = range.split("/");
  known.addSubnet(address, Number(bits), net.isIPv6(address) ? "ipv6" : "ipv4");
}

/** Express "trust proxy" function: (address, hop) => skip it? */
const trustKnownProxies = (address, hop) => {
  const family = net.isIP(address);
  return hop < MAX_HOPS && family !== 0 && known.check(address, family === 6 ? "ipv6" : "ipv4");
};

module.exports = { trustKnownProxies };
