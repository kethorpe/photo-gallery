import { useCallback, useEffect, useRef, useState } from "react";
import { listPhotos, type Photo } from "./api";

/** The endless-scroll feed: pages in newest first, and lets uploads and deletes edit it locally. */
export function useFeed() {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [started, setStarted] = useState(false); // first page requested
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);

  const loadMore = useCallback(async () => {
    if (inFlight.current || !hasMore) return;
    inFlight.current = true;
    setLoading(true);
    setError("");
    try {
      const page = await listPhotos(cursor);
      setPhotos((prev) => {
        const have = new Set(prev.map((p) => p.id));
        return [...prev, ...page.items.filter((p) => !have.has(p.id))];
      });
      setCursor(page.nextCursor);
      setHasMore(page.nextCursor !== null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t load photos");
    } finally {
      inFlight.current = false;
      setLoading(false);
      setStarted(true);
    }
  }, [cursor, hasMore]);

  // Nothing else triggers the very first page.
  const first = useRef(false);
  useEffect(() => {
    if (first.current) return;
    first.current = true;
    void loadMore();
  }, [loadMore]);

  const prepend = useCallback((photo: Photo) => {
    setPhotos((prev) => (prev.some((p) => p.id === photo.id) ? prev : [photo, ...prev]));
  }, []);
  const remove = useCallback((id: string) => setPhotos((prev) => prev.filter((p) => p.id !== id)), []);

  return { photos, hasMore, loading, started, error, loadMore, prepend, remove };
}
