import { AwsClient } from "aws4fetch";
import type { Bindings } from "../env";

let cached: { key: string; client: AwsClient } | undefined;

function client(env: Bindings): AwsClient {
  if (!cached || cached.key !== env.R2_ACCESS_KEY_ID) {
    cached = {
      key: env.R2_ACCESS_KEY_ID,
      client: new AwsClient({
        accessKeyId: env.R2_ACCESS_KEY_ID,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY,
        service: "s3",
        region: "auto",
      }),
    };
  }
  return cached.client;
}

function objectUrl(env: Bindings, key: string): URL {
  const endpoint = env.R2_ENDPOINT.replace(/\/+$/, "");
  const path = key.split("/").map(encodeURIComponent).join("/");
  return new URL(`${endpoint}/${env.R2_BUCKET_NAME}/${path}`);
}

async function presign(
  env: Bindings,
  method: "GET" | "PUT",
  key: string,
  expiresIn: number,
  query: Record<string, string> = {},
): Promise<string> {
  const url = objectUrl(env, key);
  url.searchParams.set("X-Amz-Expires", String(expiresIn));
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  const signed = await client(env).sign(new Request(url, { method }), { aws: { signQuery: true } });
  return signed.url;
}

export function presignPut(env: Bindings, key: string, expiresIn = 60 * 60): Promise<string> {
  return presign(env, "PUT", key, expiresIn);
}

/** Short-lived inline GET (dashboard thumbnails). */
export function presignPreview(env: Bindings, key: string, expiresIn = 60 * 60): Promise<string> {
  return presign(env, "GET", key, expiresIn, { "response-cache-control": `private, max-age=${expiresIn}` });
}

export function presignDownload(env: Bindings, key: string, fileName: string, expiresIn = 300): Promise<string> {
  const safeName = fileName.replace(/["\\\r\n\0]/g, "_");
  return presign(env, "GET", key, expiresIn, {
    "response-content-disposition": `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    "response-cache-control": "no-store",
  });
}

export async function listAll(bucket: R2Bucket, prefix: string): Promise<R2Object[]> {
  const objects: R2Object[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, cursor, limit: 1000 });
    objects.push(...page.objects);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return objects;
}

/** Deletes every object under `prefix`; returns how many bytes were removed. */
export async function deletePrefix(bucket: R2Bucket, prefix: string): Promise<{ count: number; bytes: number }> {
  const objects = await listAll(bucket, prefix);
  for (let i = 0; i < objects.length; i += 1000) {
    await bucket.delete(objects.slice(i, i + 1000).map((o) => o.key));
  }
  return { count: objects.length, bytes: objects.reduce((sum, o) => sum + o.size, 0) };
}
