/** A tiny S3-compatible server kept in memory: only the commands the app uses. For local tests, never for real files. */
const http = require("http");
const crypto = require("crypto");

const xml = (text) => String(text).replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`);

const startS3 = (port = 0) =>
  new Promise((resolve) => {
    const objects = new Map(); // "bucket/key" -> { body, type, cache, at, etag }
    const put = (id, body, headers = {}) =>
      objects.set(id, { body, type: headers["content-type"] || "application/octet-stream", cache: headers["cache-control"], at: new Date(), etag: `"${crypto.createHash("md5").update(body).digest("hex")}"` });
    const fail = (res, status, code) => {
      res.writeHead(status, { "content-type": "application/xml" });
      res.end(`<?xml version="1.0"?><Error><Code>${code}</Code><Message>${code}</Message></Error>`);
    };
    const server = http.createServer(async (req, res) => {
      const cors = { "access-control-allow-origin": req.headers.origin || "*", "access-control-allow-methods": "PUT", "access-control-allow-headers": "*", "access-control-expose-headers": "etag" };
      for (const [name, value] of Object.entries(cors)) res.setHeader(name, value);
      if (req.method === "OPTIONS") return res.writeHead(204).end();
      const url = new URL(req.url, "http://s3");
      const id = decodeURIComponent(url.pathname.slice(1));
      const chunks = [];
      try { for await (const chunk of req) chunks.push(chunk); } catch { return; } // cut off half-way: nothing is stored, as in the real storage
      if (req.method === "PUT") {
        const source = req.headers["x-amz-copy-source"];
        if (source) {
          const from = objects.get(decodeURIComponent(source).replace(/^\//, ""));
          if (!from) return fail(res, 404, "NoSuchKey");
          objects.set(id, { ...from, at: new Date() });
          return res.writeHead(200, { "content-type": "application/xml" }).end(`<CopyObjectResult><ETag>${from.etag}</ETag></CopyObjectResult>`);
        }
        put(id, Buffer.concat(chunks), req.headers);
        return res.writeHead(200, { etag: objects.get(id).etag }).end();
      }
      if (req.method === "DELETE") return objects.delete(id), res.writeHead(204).end();
      if (req.method === "GET" && url.searchParams.has("list-type")) {
        const prefix = `${id.replace(/\/$/, "")}/${url.searchParams.get("prefix") || ""}`;
        const found = [...objects].filter(([key]) => key.startsWith(prefix));
        res.writeHead(200, { "content-type": "application/xml" });
        return res.end(`<ListBucketResult><IsTruncated>false</IsTruncated>${found.map(([key, o]) => `<Contents><Key>${xml(key.slice(key.indexOf("/") + 1))}</Key><Size>${o.body.length}</Size><LastModified>${o.at.toISOString()}</LastModified></Contents>`).join("")}</ListBucketResult>`);
      }
      const object = objects.get(id);
      if (!object) return req.method === "HEAD" ? res.writeHead(404).end() : fail(res, 404, "NoSuchKey");
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || "");
      const from = range ? Number(range[1]) : 0;
      const to = range && range[2] ? Math.min(Number(range[2]), object.body.length - 1) : object.body.length - 1;
      const body = object.body.subarray(from, to + 1);
      res.writeHead(range ? 206 : 200, {
        "content-type": url.searchParams.get("response-content-type") ?? object.type, "content-length": body.length, etag: object.etag, "last-modified": object.at.toUTCString(),
        ...(object.cache ? { "cache-control": object.cache } : {}),
        ...(range ? { "content-range": `bytes ${from}-${to}/${object.body.length}` } : {}),
      });
      return res.end(req.method === "HEAD" ? undefined : body);
    });
    server.listen(port, "127.0.0.1", () => resolve({ server, objects, put, url: `http://127.0.0.1:${server.address().port}` }));
  });

module.exports = { startS3 };
