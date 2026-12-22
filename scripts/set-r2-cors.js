#!/usr/bin/env node
require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });

const { S3Client, PutBucketCorsCommand, GetBucketCorsCommand } = require("@aws-sdk/client-s3");

function fail(message) {
  console.error(`\n✗ ${message}\n`);
  process.exit(1);
}

async function main() {
  const origins = process.argv.slice(2);
  // A wildcard or plain-http origin would let any site (or a MITM) upload into the bucket.
  const bad = origins.filter((o) => o === "*" || !/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(o) && !/^http:\/\/localhost(:\d+)?$/.test(o));
  if (bad.length > 0) {
    console.error(`Refusing unsafe origin(s): ${bad.join(", ")}. Use exact https:// origins (http://localhost only for development).`);
    process.exit(1);
  }
  if (origins.length === 0) {
    fail('Usage: node scripts/set-r2-cors.js "http://localhost:3000"');
  }

  for (const key of ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"]) {
    if (!process.env[key]) fail(`Missing ${key} in .env`);
  }

  const endpoint = new URL(process.env.R2_ENDPOINT || `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`);
  // With a bucket name on the end of R2_ENDPOINT, every object lives in that bucket.
  const [pathBucket] = endpoint.pathname.split("/").filter(Boolean);
  const videoBucket = pathBucket || process.env.R2_BUCKET;

  const client = new S3Client({
    region: "auto",
    endpoint: endpoint.origin,
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
    },
    forcePathStyle: true,
  });

  console.log(`Setting CORS on bucket "${videoBucket}" for origins:`);
  origins.forEach((o) => console.log(`  - ${o}`));

  await client.send(
    new PutBucketCorsCommand({
      Bucket: videoBucket,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: origins,
            // Least privilege: browsers only ever PUT encoded video via presigned URLs.
            // Playback goes through the app's authenticated /stream proxy, never directly to R2.
            AllowedMethods: ["PUT"],
            AllowedHeaders: ["content-type"],
            MaxAgeSeconds: 3600,
          },
          // Only when segments are served from an R2 custom domain (R2_PUBLIC_BASE_URL):
          // the player then reads encrypted segments straight from that domain.
          ...(process.env.R2_PUBLIC_BASE_URL
            ? [
                {
                  AllowedOrigins: origins,
                  AllowedMethods: ["GET", "HEAD"],
                  AllowedHeaders: ["range"],
                  ExposeHeaders: ["content-length", "content-range", "etag"],
                  MaxAgeSeconds: 86400,
                },
              ]
            : []),
        ],
      },
    }),
  );

  // Course documents in their own private bucket: browsers upload there too, never read.
  const documentsBucket = process.env.R2_DOCUMENTS_BUCKET;
  const buckets = [videoBucket];
  if (!pathBucket && documentsBucket && documentsBucket !== process.env.R2_BUCKET) {
    console.log(`Setting upload-only CORS on documents bucket "${documentsBucket}"`);
    await client.send(
      new PutBucketCorsCommand({
        Bucket: documentsBucket,
        CORSConfiguration: {
          CORSRules: [{ AllowedOrigins: origins, AllowedMethods: ["PUT"], AllowedHeaders: ["content-type"], MaxAgeSeconds: 3600 }],
        },
      }),
    );
    buckets.push(documentsBucket);
  }

  console.log("\n✓ CORS policy set. Verifying by reading it back...\n");

  for (const bucket of buckets) {
    const current = await client.send(new GetBucketCorsCommand({ Bucket: bucket }));
    console.log(`${bucket}: ${JSON.stringify(current.CORSRules, null, 2)}`);
  }
}

main().catch((err) => {
  console.error("\n✗ Failed to set CORS policy:");
  console.error(err);
  if (err.name === "InvalidAccessKeyId" || err.name === "SignatureDoesNotMatch" || err.$metadata?.httpStatusCode === 403) {
    console.error(
      "\nThis looks like an R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY problem in your .env — double check " +
      "the API token was created with Object Read & Write (or Admin) permissions on this bucket, and that " +
      "you copied both values correctly (the secret is only shown once when the token is created).",
    );
  }
  process.exit(1);
});
