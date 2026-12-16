import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { requireOwner } from "./auth";
import {
  decodeCursor,
  encodeCursor,
  getPhotos,
  keyFor,
  VARIANTS,
  type PhotoRecord,
  type Variant,
} from "./photos";
import { getStorage, LOCAL_ROOT, localFilePath } from "./storage";

export const app = express();
app.use(express.json({ limit: "20kb" }));

const BASE_PATH = (process.env.BASE_PATH ?? "/projects/flickr").replace(/\/$/, "");
const IMMUTABLE = "public, max-age=31536000, immutable";
const PENDING_TTL_SECONDS = 24 * 3600;

const LIMITS: Record<Variant, number> = {
  thumb: 1 * 1024 * 1024,
  display: 8 * 1024 * 1024,
  original: 40 * 1024 * 1024,
};
const ORIGINAL_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as const;

const urlFor = (rec: PhotoRecord, v: Exclude<Variant, "original">) => `${BASE_PATH}/photos/${rec.id}/${v}.jpg`;

/** What browsers get. Never includes the original's storage key. */
function toPublic(rec: PhotoRecord) {
  return {
    id: rec.id,
    title: rec.title,
    width: rec.width,
    height: rec.height,
    placeholder: rec.placeholder,
    thumbUrl: urlFor(rec, "thumb"),
    displayUrl: urlFor(rec, "display"),
    publishedAt: rec.publishedAt,
  };
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

// ---- Public: the endless-scroll feed. Newest first, one page per call. ----
app.get("/api/photos", async (req, res) => {
  const parsedLimit = Number.parseInt(String(req.query.limit ?? ""), 10);
  const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 48) : 24;

  let after;
  if (typeof req.query.cursor === "string" && req.query.cursor) {
    after = decodeCursor(req.query.cursor);
    if (!after) {
      res.status(400).json({ error: "That page link is invalid. Reload the gallery." });
      return;
    }
  }

  const { items, last } = await getPhotos().list(limit, after ?? undefined);
  // Short browser cache keeps back/forward snappy; new uploads still show up within a minute.
  res.set("Cache-Control", "public, max-age=30");
  res.json({ items: items.map(toPublic), nextCursor: last ? encodeCursor(last) : null });
});

// ---- Owner only: upload flow ----

const uploadSchema = z.object({
  title: z.string().trim().max(120, "Keep the title under 120 characters").optional(),
  originalType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  width: z.number().int().min(1).max(30000),
  height: z.number().int().min(1).max(30000),
  placeholder: z.string().min(20).max(3000).regex(/^[A-Za-z0-9+/=]+$/, "Placeholder must be base64"),
  sizes: z.object({
    thumb: z.number().int().min(1).max(LIMITS.thumb),
    display: z.number().int().min(1).max(LIMITS.display),
    original: z.number().int().min(1).max(LIMITS.original),
  }),
});

// Step 1: tell the server what you're about to upload. It answers with one presigned PUT per file.
app.post("/api/photos/upload-requests", requireOwner, async (req, res) => {
  const parsed = uploadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid upload request" });
    return;
  }
  const { title, originalType, width, height, placeholder, sizes } = parsed.data;

  const id = randomUUID();
  const now = new Date();
  const rec: PhotoRecord = {
    id,
    status: "uploading",
    title: title || undefined,
    width,
    height,
    placeholder,
    originalType,
    originalKey: `originals/${id}.${ORIGINAL_TYPES[originalType]}`,
    sizes,
    createdAt: now.toISOString(),
    expiresAt: Math.floor(now.getTime() / 1000) + PENDING_TTL_SECONDS,
  };
  await getPhotos().createPending(rec);

  const storage = getStorage();
  const [thumb, display, original] = await Promise.all([
    storage.presignPut(keyFor(rec, "thumb"), { contentType: "image/jpeg", size: sizes.thumb, cacheControl: IMMUTABLE }),
    storage.presignPut(keyFor(rec, "display"), { contentType: "image/jpeg", size: sizes.display, cacheControl: IMMUTABLE }),
    storage.presignPut(keyFor(rec, "original"), { contentType: originalType, size: sizes.original }),
  ]);
  res.status(201).json({ id, uploads: { thumb, display, original } });
});

// Step 2: after the browser has PUT all three files, confirm. Only then does the photo go live.
app.post("/api/photos/:id/complete", requireOwner, async (req, res) => {
  const store = getPhotos();
  const rec = await store.get(req.params.id);
  if (!rec) {
    res.status(404).json({ error: "That upload expired. Start it again." });
    return;
  }
  if (rec.status === "ready") {
    res.json(toPublic(rec)); // finishing twice is harmless
    return;
  }

  const storage = getStorage();
  const missing: Variant[] = [];
  for (const v of VARIANTS) {
    const found = await storage.head(keyFor(rec, v));
    if (!found || found.size !== rec.sizes[v]) missing.push(v);
  }
  if (missing.length) {
    res.status(409).json({ error: `Upload incomplete (${missing.join(", ")}). Try again.` });
    return;
  }

  const ready = await store.markReady(rec.id, new Date().toISOString());
  if (!ready) {
    // Someone else finished it between our read and write.
    const again = await store.get(rec.id);
    if (again?.status === "ready") {
      res.json(toPublic(again));
      return;
    }
    res.status(409).json({ error: "That upload can't be completed. Start it again." });
    return;
  }
  res.json(toPublic(ready));
});

app.delete("/api/photos/:id", requireOwner, async (req, res) => {
  const store = getPhotos();
  const rec = await store.get(req.params.id);
  if (!rec) {
    res.status(404).json({ error: "That photo no longer exists" });
    return;
  }
  // Files first, record last: if file deletion fails the photo stays visible and you can retry.
  const storage = getStorage();
  await storage.remove(VARIANTS.map((v) => keyFor(rec, v)));
  await store.remove(rec.id);
  try {
    await storage.invalidate([`/photos/${rec.id}/*`, `${BASE_PATH}/photos/${rec.id}/*`]);
  } catch (err) {
    console.error("[gallery] CDN invalidation failed (photo is already deleted)", err);
  }
  res.status(204).end();
});

// ---- Local development only: stands in for S3 and the CDN. Never reachable on Lambda. ----
if (!process.env.AWS_LAMBDA_FUNCTION_NAME && !process.env.PHOTOS_BUCKET) {
  // The Vite dev server (another origin) PUTs straight to this stand-in, like the browser does to S3.
  app.use("/__dev", (req: Request, res: Response, next: NextFunction) => {
    res.set({
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "PUT, OPTIONS",
      "Access-Control-Allow-Headers": "*",
    });
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });
  app.put("/__dev/upload/*", express.raw({ type: "*/*", limit: "60mb" }), async (req: Request, res: Response) => {
    try {
      const key = (req.params as Record<string, string>)[0];
      const body = req.body as Buffer;
      if (Number(req.query.size) !== body.length) {
        res.status(403).send("Size does not match the presigned request");
        return;
      }
      const file = localFilePath(key);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, body);
      res.status(200).end();
    } catch {
      res.status(400).send("Bad upload");
    }
  });
  // Serve images exactly where production serves them: /projects/flickr/photos/<id>/<variant>.jpg
  app.use(`${BASE_PATH}/photos`, express.static(path.join(LOCAL_ROOT, "photos"), { immutable: true, maxAge: "1y" }));
  app.use("/photos", express.static(path.join(LOCAL_ROOT, "photos"), { immutable: true, maxAge: "1y" }));
}

app.use((err: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
  const status = err.status && err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status === 500) console.error(err);
  res.status(status).json({ error: status === 500 ? "Something went wrong on our end" : "Invalid request" });
});
