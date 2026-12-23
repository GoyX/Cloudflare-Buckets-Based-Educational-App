/** R2 through its S3 interface: one way for both hosts. Nothing here ever lists, moves or renames a stored file. */
import { AwsClient } from "aws4fetch";
import { env } from "../core/env";

let client: AwsClient | null = null;
const signer = () => (client ??= new AwsClient({ accessKeyId: env().r2.keyId, secretAccessKey: env().r2.secret, region: "auto", service: "s3", retries: 0 }));
/** `<endpoint>/<bucket>/<key>`, also when the endpoint already ends with a bucket's name: that is where the files are. */
export const objectUrl = (key: string, bucket = env().r2.bucket) => `${env().r2.endpoint}/${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;

export class StorageError extends Error { constructor(public status: 404 | 502 | 504) { super(`storage ${status}`); } }
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Opens an object. Only the wait for its headers is timed and repeated: bytes that have begun to flow cannot be sent again. */
export const openObject = async (key: string, { bucket, range, signal }: { bucket?: string; range?: string; signal?: AbortSignal } = {}): Promise<Response> => {
  let failure: StorageError = new StorageError(502);
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await pause(150 * 3 ** (attempt - 1));
    signal?.throwIfAborted();
    const control = new AbortController();
    const stop = () => control.abort();
    signal?.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(stop, 8000);
    try {
      const request = await signer().sign(objectUrl(key, bucket), { headers: range ? { range } : {} });
      const response = await fetch(request, { signal: control.signal });
      if (response.ok) return response;
      await response.body?.cancel();
      if (response.status === 404) throw new StorageError(404);
      failure = new StorageError(502);
      if (response.status < 500 && response.status !== 429) throw failure;
    } catch (error) {
      if (signal?.aborted || (error instanceof StorageError && error.status === 404)) throw error;
      if (!(error instanceof StorageError)) failure = new StorageError(control.signal.aborted ? 504 : 502);
    } finally {
      clearTimeout(timer);
    }
  }
  throw failure;
};
export const storageAnswers = async () => {
  try {
    const response = await fetch(await signer().sign(objectUrl("hls/__diagnostic__/probe"), { method: "HEAD" }), { signal: AbortSignal.timeout(4000) });
    return response.ok || response.status === 404;
  } catch {
    return false;
  }
};
export const send = async (method: "PUT" | "DELETE" | "HEAD", key: string, { bucket, body, headers }: { bucket?: string; body?: BodyInit; headers?: Record<string, string> } = {}) => {
  const response = await fetch(await signer().sign(objectUrl(key, bucket), { method, body, headers }), { signal: AbortSignal.timeout(30_000) });
  await response.body?.cancel();
  if (!response.ok && !(method === "DELETE" && response.status === 404)) throw new StorageError(response.status === 404 ? 404 : 502);
  return response.headers;
};
/** An address the admin's browser may upload one file to, for a limited time. Its length and type are part of the signature. */
export const uploadUrl = async (key: string, { bucket, seconds, headers }: { bucket?: string; seconds: number; headers?: Record<string, string> }) => {
  const url = new URL(objectUrl(key, bucket));
  url.searchParams.set("X-Amz-Expires", String(seconds));
  return (await signer().sign(url.toString(), { method: "PUT", headers, aws: { signQuery: true, allHeaders: true } })).url;
};
