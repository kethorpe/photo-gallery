export const ACCEPTED = ["image/jpeg", "image/png", "image/webp"];
export const MAX_ORIGINAL = 40 * 1024 * 1024;

export interface Prepared {
  width: number;
  height: number;
  thumb: Blob;
  display: Blob;
  /** Base64 (no data: prefix) of a ~24px JPEG. */
  placeholder: string;
}

function toJpeg(bitmap: ImageBitmap, maxEdge: number, quality: number): Promise<Blob> {
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height)); // never enlarge
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.reject(new Error("This browser can’t process images."));
  ctx.fillStyle = "#fff"; // transparent PNGs get a white background instead of black
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, w, h);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn’t resize that image."))), "image/jpeg", quality),
  );
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("Couldn’t read the image."));
    reader.readAsDataURL(blob);
  });
}

/**
 * Makes the two sizes the gallery shows, plus the tiny blur placeholder. Re-encoding through a
 * canvas also strips EXIF (including GPS location) from everything public. The untouched
 * original goes to private storage.
 */
export async function prepare(file: File): Promise<Prepared> {
  if (!ACCEPTED.includes(file.type)) throw new Error("Use a JPEG, PNG or WebP file.");
  if (file.size > MAX_ORIGINAL) throw new Error("That file is over 40 MB.");

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file); // applies the camera's rotation
  } catch {
    throw new Error("Couldn’t open that image. It may be damaged.");
  }
  try {
    const [display, thumb, tiny] = await Promise.all([
      toJpeg(bitmap, 2048, 0.85),
      toJpeg(bitmap, 720, 0.8),
      toJpeg(bitmap, 24, 0.5),
    ]);
    return { width: bitmap.width, height: bitmap.height, display, thumb, placeholder: await toBase64(tiny) };
  } finally {
    bitmap.close();
  }
}
