import { useRef, useState, type ChangeEvent } from "react";
import { completeUpload, putToStorage, requestUpload, type Photo } from "../api";
import { ACCEPTED, prepare } from "../image";

interface Item {
  key: number;
  file: File;
  state: "queued" | "working" | "done" | "failed";
  step?: string;
  error?: string;
}

let nextKey = 1;

export default function UploadPanel({ onUploaded }: { onUploaded: (p: Photo) => void }) {
  const [items, setItems] = useState<Item[]>([]);
  const [title, setTitle] = useState("");
  const running = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  const patch = (key: number, change: Partial<Item>) =>
    setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...change } : it)));

  async function uploadOne(item: Item, photoTitle: string) {
    try {
      patch(item.key, { state: "working", step: "Preparing", error: undefined });
      const prepared = await prepare(item.file);

      patch(item.key, { step: "Uploading" });
      const req = await requestUpload({
        title: photoTitle || undefined,
        originalType: item.file.type,
        width: prepared.width,
        height: prepared.height,
        placeholder: prepared.placeholder,
        sizes: { thumb: prepared.thumb.size, display: prepared.display.size, original: item.file.size },
      });
      await Promise.all([
        putToStorage(req.uploads.thumb, prepared.thumb),
        putToStorage(req.uploads.display, prepared.display),
        putToStorage(req.uploads.original, item.file),
      ]);

      patch(item.key, { step: "Publishing" });
      onUploaded(await completeUpload(req.id));
      patch(item.key, { state: "done", step: undefined });
    } catch (err) {
      patch(item.key, { state: "failed", step: undefined, error: err instanceof Error ? err.message : "Upload failed" });
    }
  }

  async function run(batch: Item[], photoTitle: string) {
    if (running.current) return;
    running.current = true;
    try {
      for (const item of batch) await uploadOne(item, photoTitle); // one photo at a time keeps phones responsive
    } finally {
      running.current = false;
    }
  }

  function onPick(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    const batch: Item[] = files.map((file) => ({ key: nextKey++, file, state: "queued" }));
    setItems((prev) => [...batch, ...prev.filter((p) => p.state !== "done")]);
    // A title only makes sense for a single photo; a batch is published untitled.
    const photoTitle = files.length === 1 ? title.trim() : "";
    if (files.length === 1) setTitle("");
    void run(batch, photoTitle);
  }

  const busy = items.some((i) => i.state === "queued" || i.state === "working");

  return (
    <section className="upload" aria-label="Upload photos">
      <label className="field">
        Title for a single photo (optional)
        <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} disabled={busy} />
      </label>
      <div className="upload-actions">
        <button type="button" onClick={() => input.current?.click()} disabled={busy}>
          {busy ? "Uploading…" : "Choose photos"}
        </button>
        <span className="hint">JPEG, PNG or WebP, up to 40 MB each. Location data is removed from the public copies.</span>
      </div>
      <input ref={input} type="file" accept={ACCEPTED.join(",")} multiple hidden onChange={onPick} />

      {items.length > 0 && (
        <ul className="upload-list">
          {items.map((it) => (
            <li key={it.key} className={it.state}>
              <span className="name">{it.file.name}</span>
              <span className="state" role={it.state === "failed" ? "alert" : undefined}>
                {it.state === "queued" && "Waiting"}
                {it.state === "working" && `${it.step}…`}
                {it.state === "done" && "Published"}
                {it.state === "failed" && it.error}
              </span>
              {it.state === "failed" && (
                <button type="button" className="link" disabled={busy} onClick={() => void run([it], "")}>
                  Try again
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
