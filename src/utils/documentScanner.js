/**
 * Optional malware scanning through a ClamAV daemon (clamd INSTREAM protocol).
 * Set CLAMAV_HOST to enable. When enabled it fails closed: a file that could not
 * be scanned is not published.
 */
const net = require("net");
const fs = require("fs");
const { getConfig } = require("../config");

const TIMEOUT_MS = 120 * 1000;

const isConfigured = () => !!getConfig().documents.clamavHost;

const instream = (filePath, host, port) =>
  new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    const file = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
    let reply = "";
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      file.destroy();
      socket.destroy();
      if (error) reject(error);
      else resolve(value);
    };
    socket.setTimeout(TIMEOUT_MS, () => finish(new Error("clamd timed out")));
    socket.on("error", (error) => finish(error));
    socket.on("data", (chunk) => {
      reply += chunk.toString("utf8");
    });
    socket.on("close", () => {
      const text = reply.replace(/\0/g, "").trim();
      const found = /^stream: (.+) FOUND$/.exec(text);
      if (found) return finish(null, { status: "infected", signature: found[1] });
      if (/^stream: OK$/.test(text)) return finish(null, { status: "clean" });
      return finish(new Error(`clamd: ${text || "no reply"}`));
    });
    socket.on("connect", () => {
      socket.write("zINSTREAM\0");
      file.on("data", (chunk) => {
        const header = Buffer.alloc(4);
        header.writeUInt32BE(chunk.length);
        socket.write(header);
        if (!socket.write(chunk)) {
          file.pause();
          socket.once("drain", () => file.resume());
        }
      });
      file.on("end", () => socket.write(Buffer.alloc(4)));
      file.on("error", (error) => finish(error));
    });
  });

/** @returns {Promise<{status: "clean"|"infected"|"not_scanned", signature?: string}>} */
const scanFile = async (filePath) => {
  const { clamavHost, clamavPort } = getConfig().documents;
  if (!clamavHost) return { status: "not_scanned" };
  return instream(filePath, clamavHost, clamavPort);
};

module.exports = { scanFile, isConfigured };
