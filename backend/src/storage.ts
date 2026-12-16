import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { CloudFrontClient, CreateInvalidationCommand } from "@aws-sdk/client-cloudfront";
import { DeleteObjectsCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { fromEnv } from "./dynamo";

export interface PutTarget {
  url: string;
  /** Headers the browser must send with the PUT, exactly as given. */
  headers: Record<string, string>;
}

export interface Storage {
  presignPut(key: string, opts: { contentType: string; size: number; cacheControl?: string }): Promise<PutTarget>;
  head(key: string): Promise<{ size: number } | null>;
  remove(keys: string[]): Promise<void>;
  /** Clears CDN caches. Best effort. */
  invalidate(paths: string[]): Promise<void>;
}

const isNotFound = (err: unknown) =>
  (err as { name?: string }).name === "NotFound" ||
  (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404;

function s3Storage(bucket: string): Storage {
  const s3 = new S3Client({
    // Newer SDKs add checksum params to presigned URLs by default. A browser PUT can't
    // satisfy them, so only compute checksums when S3 requires one.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  let distributionId: Promise<string | undefined> | undefined;

  const findDistribution = () => {
    distributionId ??= (async () => {
      const name = process.env.DISTRIBUTION_PARAM;
      if (!name) return undefined;
      const out = await new SSMClient({}).send(new GetParameterCommand({ Name: name }));
      return out.Parameter?.Value;
    })();
    return distributionId;
  };

  return {
    async presignPut(key, { contentType, size, cacheControl }) {
      // ContentLength is signed, so S3 rejects a body of any other size. Content-Type is
      // signed too (the presigner leaves it out unless asked), so the type can't be swapped.
      const url = await getSignedUrl(
        s3,
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          ContentType: contentType,
          ContentLength: size,
          CacheControl: cacheControl,
        }),
        { expiresIn: 1800, signableHeaders: new Set(["content-type", "cache-control"]) },
      );
      return { url, headers: { "Content-Type": contentType, ...(cacheControl ? { "Cache-Control": cacheControl } : {}) } };
    },
    async head(key) {
      try {
        const out = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return { size: out.ContentLength ?? 0 };
      } catch (err) {
        if (isNotFound(err)) return null;
        throw err;
      }
    },
    async remove(keys) {
      const out = await s3.send(
        new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true } }),
      );
      if (out.Errors?.length) throw new Error(`Could not delete: ${out.Errors.map((e) => e.Key).join(", ")}`);
    },
    async invalidate(paths) {
      const id = await findDistribution();
      if (!id) {
        console.warn("[storage] DISTRIBUTION_PARAM not set; skipping CDN invalidation");
        return;
      }
      await new CloudFrontClient({}).send(
        new CreateInvalidationCommand({
          DistributionId: id,
          InvalidationBatch: { CallerReference: randomUUID(), Paths: { Quantity: paths.length, Items: paths } },
        }),
      );
    },
  };
}

// ---- Local mode: no AWS. Files live on disk and this server plays the part of S3. ----

export const LOCAL_ROOT = path.resolve(process.env.LOCAL_DATA_DIR ?? ".local-data");

export function localFilePath(key: string): string {
  const p = path.resolve(LOCAL_ROOT, key);
  if (!p.startsWith(LOCAL_ROOT + path.sep)) throw new Error("Invalid key");
  return p;
}

function localStorage(): Storage {
  const base = process.env.LOCAL_PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 3001}`;
  return {
    async presignPut(key, { contentType, size, cacheControl }) {
      const url = `${base}/__dev/upload/${key}?size=${size}&type=${encodeURIComponent(contentType)}`;
      return { url, headers: { "Content-Type": contentType, ...(cacheControl ? { "Cache-Control": cacheControl } : {}) } };
    },
    async head(key) {
      try {
        return { size: (await fs.stat(localFilePath(key))).size };
      } catch {
        return null;
      }
    },
    async remove(keys) {
      await Promise.all(keys.map((k) => fs.rm(localFilePath(k), { force: true })));
    },
    async invalidate() {},
  };
}

let storage: Storage | undefined;
export function getStorage(): Storage {
  if (!storage) {
    const bucket = fromEnv("PHOTOS_BUCKET");
    storage = bucket ? s3Storage(bucket) : localStorage();
  }
  return storage;
}
