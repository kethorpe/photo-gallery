import { getIdToken } from "./auth";

export interface Photo {
  id: string;
  title?: string;
  width: number;
  height: number;
  /** Base64 JPEG, a few hundred bytes, shown blurred until the real image arrives. */
  placeholder: string;
  thumbUrl: string;
  displayUrl: string;
  publishedAt?: string;
}

export interface PutTarget {
  url: string;
  headers: Record<string, string>;
}

export interface UploadMeta {
  title?: string;
  originalType: string;
  width: number;
  height: number;
  placeholder: string;
  sizes: { thumb: number; display: number; original: number };
}

// BASE_URL is /projects/flickr/ in every environment, so API calls resolve under the same prefix.
const API = `${import.meta.env.BASE_URL}api`;

async function request<T>(path: string, init: RequestInit = {}, authed = false): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set("Content-Type", "application/json");
  if (authed) {
    const token = await getIdToken();
    if (!token) throw new Error("Sign in to do this");
    headers.set("Authorization", `Bearer ${token}`);
  }
  const res = await fetch(`${API}${path}`, { ...init, headers });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new Error(body.error ?? body.message ?? `Request failed (${res.status})`);
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

export const listPhotos = (cursor: string | null, limit = 24) => {
  const q = new URLSearchParams({ limit: String(limit) });
  if (cursor) q.set("cursor", cursor);
  return request<{ items: Photo[]; nextCursor: string | null }>(`/photos?${q}`);
};

export const requestUpload = (meta: UploadMeta) =>
  request<{ id: string; uploads: { thumb: PutTarget; display: PutTarget; original: PutTarget } }>(
    "/photos/upload-requests",
    { method: "POST", body: JSON.stringify(meta) },
    true,
  );

export const completeUpload = (id: string) =>
  request<Photo>(`/photos/${encodeURIComponent(id)}/complete`, { method: "POST" }, true);

export const deletePhoto = (id: string) =>
  request<void>(`/photos/${encodeURIComponent(id)}`, { method: "DELETE" }, true);

/** Sends a file straight to storage with the presigned URL. Does not go through the API. */
export async function putToStorage(target: PutTarget, body: Blob): Promise<void> {
  let res: Response;
  try {
    res = await fetch(target.url, { method: "PUT", headers: target.headers, body });
  } catch {
    throw new Error("Couldn’t reach photo storage. Check your connection, and that this site is allowed in the bucket’s CORS settings.");
  }
  if (!res.ok) throw new Error(`Photo storage refused the upload (${res.status}). Try again.`);
}
