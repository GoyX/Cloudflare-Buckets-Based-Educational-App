/** The visitor's address behind Cloudflare and Render. Only addresses added by proxies we know are believed. */
import { BlockList, isIP, isIPv6 } from "node:net";
import type { IncomingMessage } from "node:http";

const PRIVATE = ["127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "::1/128", "fc00::/7", "fe80::/10"];
// https://www.cloudflare.com/ips
const CLOUDFLARE = ["173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13", "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22", "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32", "2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32"];
const known = new BlockList();
for (const range of [...PRIVATE, ...CLOUDFLARE]) { const [address, bits] = range.split("/") as [string, string]; known.addSubnet(address, Number(bits), isIPv6(address) ? "ipv6" : "ipv4"); }
const plain = (address = "") => address.trim().replace(/^::ffff:(?=\d+\.)/i, "");

export const clientIp = (req: Pick<IncomingMessage, "headers" | "socket">) => {
  const chain = [...String(req.headers["x-forwarded-for"] ?? "").split(",").map(plain).filter(Boolean), plain(req.socket.remoteAddress)];
  let address = chain.pop() ?? "";
  for (let hop = 0; hop < 3 && chain.length && isIP(address) && known.check(address, isIPv6(address) ? "ipv6" : "ipv4"); hop++) address = chain.pop()!;
  return isIP(address) ? address : "";
};
