/**
 * Optional malware scanning by a ClamAV server (clamd's INSTREAM protocol). Set CLAMAV_HOST to use it.
 * Once set it fails closed: a file that could not be scanned is not published.
 */
import { createConnection } from "node:net";
import { env } from "./env";
import type { Source } from "./inspect/source";

export const scanFile = async (file: Source): Promise<{ status: "clean" | "infected" | "not_scanned"; signature?: string }> => {
  const { scanHost: host, scanPort: port } = env().documents;
  if (!host) return { status: "not_scanned" };
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host, port });
    let reply = "";
    const stop = (error: Error) => { socket.destroy(); reject(error); };
    socket.setTimeout(120_000, () => stop(new Error("clamd timed out")));
    socket.on("error", stop);
    socket.on("data", (chunk) => { reply += chunk.toString("utf8"); });
    socket.on("close", () => {
      const text = reply.replace(/\0/g, "").trim();
      const found = /^stream: (.+) FOUND$/.exec(text)?.[1];
      if (found) resolve({ status: "infected", signature: found });
      else if (text === "stream: OK") resolve({ status: "clean" });
      else reject(new Error(`clamd: ${text || "no reply"}`));
    });
    socket.on("connect", async () => {
      try {
        socket.write("zINSTREAM\0");
        for (let at = 0; at < file.size; at += 64 * 1024) {
          const chunk = await file.read(at, 64 * 1024);
          const header = Buffer.alloc(4);
          header.writeUInt32BE(chunk.length);
          socket.write(header);
          if (!socket.write(chunk)) await new Promise((done) => socket.once("drain", done));
        }
        socket.write(Buffer.alloc(4));
      } catch (error) {
        stop(error as Error);
      }
    });
  });
};
