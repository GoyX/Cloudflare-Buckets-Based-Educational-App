/**
 * R2_ENDPOINT is often pasted with the bucket name on the end. Objects then live in that
 * bucket as "<bucket>/<key>", and the requests that name a bucket elsewhere must agree.
 * These run the real S3 client and look at what it would put on the wire.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("stream");

Object.assign(process.env, { R2_ACCOUNT_ID: "acct", R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s", R2_BUCKET: "media" });
const { S3Client } = require("@aws-sdk/client-s3");
const storage = require("../src/utils/videoDelivery.js");
const { loadConfig } = require("../src/config");

const sent = [];
const listing = (keys) =>
  `<ListBucketResult>${keys.map((k) => `<Contents><Key>${k}</Key><LastModified>2026-01-01T00:00:00.000Z</LastModified></Contents>`).join("")}<IsTruncated>false</IsTruncated></ListBucketResult>`;

/** A client for this endpoint whose "network" records each request and answers it. */
const use = (endpoint, answer) => {
  process.env.R2_ENDPOINT = endpoint;
  sent.length = 0;
  storage._setClientFactoryForTests(
    () =>
      new S3Client({
        region: "auto",
        endpoint,
        forcePathStyle: true,
        credentials: { accessKeyId: "k", secretAccessKey: "s" },
        maxAttempts: 1,
        requestHandler: {
          handle: async (request) => {
            sent.push(request);
            return { response: { statusCode: 200, headers: { "content-type": "application/xml" }, body: Readable.from([Buffer.from(answer)]) } };
          },
          destroy() {},
        },
      }),
  );
};
const COPIED = "<CopyObjectResult><ETag>x</ETag></CopyObjectResult>";

for (const endpoint of ["https://acct.r2.example/media", "https://acct.r2.example/media/"]) {
  test(`bucket on the end of the endpoint (${endpoint}): copy and listing use the stored names`, async () => {
    use(endpoint, COPIED);
    await storage.copyObject("documents/staging/a", "documents/files/a");
    assert.equal(sent[0].path, "/media/media/documents/files/a", "the destination is addressed like every other write");
    assert.equal(sent[0].headers["x-amz-copy-source"], "media/media/documents/staging/a");

    use(endpoint, listing(["media/documents/staging/a"]));
    const page = await storage.listObjects("documents/staging/");
    assert.equal(sent[0].path.replace(/\/$/, ""), "/media", "a listing goes to the bucket itself");
    assert.equal(sent[0].query.prefix, "media/documents/staging/");
    assert.deepEqual(page.Contents.map((o) => o.Key), ["documents/staging/a"]);
  });
}

test("a plain endpoint is used as before", async () => {
  use("https://acct.r2.example", COPIED);
  await storage.copyObject("documents/staging/a", "documents/files/a");
  assert.equal(sent[0].headers["x-amz-copy-source"], "media/documents/staging/a");

  use("https://acct.r2.example", listing(["documents/staging/a"]));
  const page = await storage.listObjects("documents/staging/");
  assert.equal(sent[0].path.replace(/\/$/, ""), "/media");
  assert.equal(sent[0].query.prefix, "documents/staging/");
  assert.deepEqual(page.Contents.map((o) => o.Key), ["documents/staging/a"]);
});

test("a documents bucket is not counted as separate when the endpoint pins one bucket", () => {
  const env = { R2_BUCKET: "media", R2_DOCUMENTS_BUCKET: "private-docs", R2_PUBLIC_BASE_URL: "https://cdn.example" };
  assert.equal(loadConfig({ ...env, R2_ENDPOINT: "https://acct.r2.example" }).documents.bucketIsPrivate, true);
  const pinned = loadConfig({ ...env, R2_ENDPOINT: "https://acct.r2.example/media" });
  assert.equal(pinned.documents.bucketIsPrivate, false);
  assert.ok(pinned.warnings.some((w) => w.startsWith("R2_ENDPOINT")));
});
