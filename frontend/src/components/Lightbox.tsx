import { useEffect, useRef, useState } from "react";
import type { Photo } from "../api";

interface Props {
  photos: Photo[];
  index: number;
  isOwner: boolean;
  hasMore: boolean;
  onIndex: (i: number) => void;
  onClose: () => void;
  onNeedMore: () => void;
  onDelete: (photo: Photo) => Promise<void>;
}

export default function Lightbox({ photos, index, isOwner, hasMore, onIndex, onClose, onNeedMore, onDelete }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const photo = photos[index];

  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
  }, []);

  // Reset the delete confirmation whenever the photo changes.
  useEffect(() => {
    setConfirming(false);
    setError("");
  }, [photo?.id]);

  // Warm the neighbours, and ask for more when the end of what's loaded is close.
  useEffect(() => {
    for (const i of [index - 1, index + 1]) {
      const p = photos[i];
      if (p) new Image().src = p.displayUrl;
    }
    if (hasMore && index >= photos.length - 4) onNeedMore();
  }, [index, photos, hasMore, onNeedMore]);

  if (!photo) return null;

  const go = (d: number) => {
    const next = index + d;
    if (next >= 0 && next < photos.length) onIndex(next);
  };

  async function remove() {
    setDeleting(true);
    setError("");
    try {
      await onDelete(photo);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t delete that photo");
      setConfirming(false);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="lightbox"
      aria-label={photo.title ?? "Photograph"}
      onClose={onClose}
      onClick={(e) => e.target === dialog.current && dialog.current?.close()}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") go(-1);
        if (e.key === "ArrowRight") go(1);
      }}
    >
      <div className="stage">
        <img className="stage-blur" src={`data:image/jpeg;base64,${photo.placeholder}`} alt="" aria-hidden="true" />
        <img key={photo.id} className="stage-img" src={photo.displayUrl} alt={photo.title ?? "Photograph"} />
      </div>

      <button type="button" className="lb-btn lb-close" onClick={() => dialog.current?.close()} aria-label="Close">
        ✕
      </button>
      {index > 0 && (
        <button type="button" className="lb-btn lb-prev" onClick={() => go(-1)} aria-label="Previous photo">
          ‹
        </button>
      )}
      {index < photos.length - 1 && (
        <button type="button" className="lb-btn lb-next" onClick={() => go(1)} aria-label="Next photo">
          ›
        </button>
      )}

      <div className="caption">
        <p>
          {photo.title && <strong>{photo.title}</strong>}
          {photo.publishedAt && <span>{new Date(photo.publishedAt).toLocaleDateString(undefined, { dateStyle: "long" })}</span>}
        </p>
        {isOwner && (
          <p className="owner-actions">
            {confirming ? (
              <>
                <button type="button" className="lb-danger" onClick={remove} disabled={deleting}>
                  {deleting ? "Deleting…" : "Delete permanently"}
                </button>
                <button type="button" className="lb-link" onClick={() => setConfirming(false)} disabled={deleting}>
                  Keep
                </button>
              </>
            ) : (
              <button type="button" className="lb-link" onClick={() => setConfirming(true)}>
                Delete
              </button>
            )}
          </p>
        )}
        {error && (
          <p className="lb-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </dialog>
  );
}
