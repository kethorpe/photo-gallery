import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { DeleteCommand, GetCommand, PutCommand, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { z } from "zod";
import { fromEnv, getDoc } from "./dynamo";

export type Variant = "thumb" | "display" | "original";
export const VARIANTS: Variant[] = ["thumb", "display", "original"];

export interface PhotoRecord {
  id: string;
  status: "uploading" | "ready";
  title?: string;
  width: number;
  height: number;
  /** Tiny base64 JPEG shown blurred while the real image loads. */
  placeholder: string;
  originalType: string;
  originalKey: string;
  sizes: Record<Variant, number>;
  createdAt: string;
  publishedAt?: string;
  // Present only on ready photos. They are the keys of the sparse "gallery" index.
  listPk?: string;
  listSk?: string;
  // DynamoDB TTL. Set on uploads that haven't completed, removed once they do.
  expiresAt?: number;
}

export const GALLERY = "main";

/** Public (CDN) objects are under photos/. Originals are not served by the CDN at all. */
export const keyFor = (rec: Pick<PhotoRecord, "id" | "originalKey">, v: Variant) =>
  v === "original" ? rec.originalKey : `photos/${rec.id}/${v}.jpg`;

// ---- cursor: the index key of the last item returned, opaque to clients ----

const cursorSchema = z
  .object({ id: z.string().uuid(), listPk: z.literal(GALLERY), listSk: z.string().min(1).max(100) })
  .strict();
export type Cursor = z.infer<typeof cursorSchema>;

export const encodeCursor = (c: Cursor) => Buffer.from(JSON.stringify(c)).toString("base64url");

export function decodeCursor(raw: string): Cursor | null {
  try {
    const parsed = cursorSchema.safeParse(JSON.parse(Buffer.from(raw, "base64url").toString("utf8")));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export interface PhotoStore {
  createPending(rec: PhotoRecord): Promise<void>;
  get(id: string): Promise<PhotoRecord | undefined>;
  markReady(id: string, publishedAt: string): Promise<PhotoRecord | undefined>;
  list(limit: number, after?: Cursor): Promise<{ items: PhotoRecord[]; last?: Cursor }>;
  remove(id: string): Promise<void>;
}

function memoryStore(): PhotoStore {
  const items = new Map<string, PhotoRecord>();
  return {
    async createPending(rec) {
      items.set(rec.id, rec);
    },
    async get(id) {
      return items.get(id);
    },
    async markReady(id, publishedAt) {
      const rec = items.get(id);
      if (!rec || rec.status !== "uploading") return undefined;
      const ready: PhotoRecord = { ...rec, status: "ready", publishedAt, listPk: GALLERY, listSk: `${publishedAt}#${id}` };
      delete ready.expiresAt;
      items.set(id, ready);
      return ready;
    },
    async list(limit, after) {
      const all = [...items.values()]
        .filter((r) => r.listSk)
        .sort((a, b) => b.listSk!.localeCompare(a.listSk!))
        .filter((r) => !after || r.listSk! < after.listSk);
      const page = all.slice(0, limit);
      const more = all.length > limit;
      const lastItem = page[page.length - 1];
      return { items: page, last: more && lastItem ? { id: lastItem.id, listPk: GALLERY, listSk: lastItem.listSk! } : undefined };
    },
    async remove(id) {
      items.delete(id);
    },
  };
}

function dynamoStore(table: string): PhotoStore {
  const doc = getDoc();
  return {
    async createPending(rec) {
      await doc.send(new PutCommand({ TableName: table, Item: rec, ConditionExpression: "attribute_not_exists(id)" }));
    },
    async get(id) {
      const out = await doc.send(new GetCommand({ TableName: table, Key: { id } }));
      return out.Item as PhotoRecord | undefined;
    },
    async markReady(id, publishedAt) {
      try {
        const out = await doc.send(
          new UpdateCommand({
            TableName: table,
            Key: { id },
            // Setting listPk/listSk is what makes the photo appear in the sparse gallery index.
            UpdateExpression: "SET #s = :ready, publishedAt = :at, listPk = :pk, listSk = :sk REMOVE expiresAt",
            ConditionExpression: "#s = :uploading",
            ExpressionAttributeNames: { "#s": "status" },
            ExpressionAttributeValues: {
              ":ready": "ready",
              ":uploading": "uploading",
              ":at": publishedAt,
              ":pk": GALLERY,
              ":sk": `${publishedAt}#${id}`,
            },
            ReturnValues: "ALL_NEW",
          }),
        );
        return out.Attributes as PhotoRecord;
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) return undefined;
        throw err;
      }
    },
    async list(limit, after) {
      const out = await doc.send(
        new QueryCommand({
          TableName: table,
          IndexName: "gallery",
          KeyConditionExpression: "listPk = :pk",
          ExpressionAttributeValues: { ":pk": GALLERY },
          ScanIndexForward: false, // newest first
          Limit: limit,
          ExclusiveStartKey: after,
        }),
      );
      const parsed = cursorSchema.safeParse(out.LastEvaluatedKey);
      return { items: (out.Items ?? []) as PhotoRecord[], last: parsed.success ? parsed.data : undefined };
    },
    async remove(id) {
      await doc.send(new DeleteCommand({ TableName: table, Key: { id } }));
    },
  };
}

let store: PhotoStore | undefined;
export function getPhotos(): PhotoStore {
  if (!store) {
    const table = fromEnv("PHOTOS_TABLE");
    store = table ? dynamoStore(table) : memoryStore();
  }
  return store;
}
