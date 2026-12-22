/** In-memory S3/R2: the commands the app sends, including ranged reads and listing. */
const { Readable } = require("stream");

const missing = () => Object.assign(new Error("NoSuchKey"), { name: "NoSuchKey", $metadata: { httpStatusCode: 404 } });

function createFakeR2() {
  const objects = new Map(); // "bucket/key" -> { body: Buffer, at: Date }
  const state = { fail: {}, delayMs: 0, chunk: 64 * 1024, log: [] };
  const put = (key, body, bucket = "b") => objects.set(`${bucket}/${key}`, { body: Buffer.from(body), at: new Date() });
  const get = (key, bucket = "b") => objects.get(`${bucket}/${key}`);
  const keys = () => [...objects.keys()].sort();

  async function* pieces(buffer) {
    for (let i = 0; i < buffer.length; i += state.chunk) {
      if (state.delayMs) await new Promise((r) => setTimeout(r, state.delayMs));
      yield buffer.subarray(i, i + state.chunk);
    }
  }

  const send = async (command) => {
    const name = command.constructor.name;
    const input = command.input;
    state.log.push(name);
    if (state.fail[name]) throw state.fail[name];
    const id = `${input.Bucket}/${input.Key}`;
    if (name === "PutObjectCommand") return put(input.Key, input.Body, input.Bucket), {};
    if (name === "DeleteObjectCommand") return objects.delete(id), {};
    if (name === "ListObjectsV2Command") {
      const prefix = `${input.Bucket}/${input.Prefix}`;
      return { Contents: [...objects].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => ({ Key: k.slice(input.Bucket.length + 1), LastModified: v.at })), IsTruncated: false };
    }
    if (name === "CopyObjectCommand") {
      const source = objects.get(input.CopySource);
      if (!source) throw missing();
      return objects.set(id, { body: Buffer.from(source.body), at: new Date() }), {};
    }
    const object = objects.get(id);
    if (!object) throw missing();
    if (name === "HeadObjectCommand") return { ContentLength: object.body.length };
    if (name === "GetObjectCommand") {
      let body = object.body;
      const m = /^bytes=(\d+)-(\d+)$/.exec(input.Range || "");
      if (m) body = body.subarray(Number(m[1]), Number(m[2]) + 1);
      return { Body: Readable.from(pieces(body), { objectMode: false }), ContentLength: body.length };
    }
    throw new Error(`fakeR2: unsupported ${name}`);
  };

  return { send, put, get, keys, objects, state, reset: () => { objects.clear(); state.fail = {}; state.delayMs = 0; state.log.length = 0; } };
}

module.exports = { createFakeR2 };
