import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Photo } from "../api";
import { justify } from "../layout";

interface Props {
  photos: Photo[];
  hasMore: boolean;
  loading: boolean;
  started: boolean;
  error: string;
  isOwner: boolean;
  onLoadMore: () => void;
  onOpen: (index: number) => void;
}

const GAP = 6;

function Tile({ photo, width, height, onOpen }: { photo: Photo; width: number; height: number; onOpen: () => void }) {
  const [loaded, setLoaded] = useState(false);
  const img = useRef<HTMLImageElement>(null);

  // A cached image can finish before React attaches onLoad.
  useEffect(() => {
    if (img.current?.complete && img.current.naturalWidth > 0) setLoaded(true);
  }, []);

  return (
    <button
      type="button"
      className="tile"
      style={{ width, height }}
      onClick={onOpen}
      aria-label={photo.title ? `Open ${photo.title}` : "Open photograph"}
    >
      <img className="blur" src={`data:image/jpeg;base64,${photo.placeholder}`} alt="" aria-hidden="true" />
      <img
        ref={img}
        className={loaded ? "sharp is-loaded" : "sharp"}
        src={photo.thumbUrl}
        alt={photo.title ?? "Photograph"}
        width={photo.width}
        height={photo.height}
        loading="lazy"
        decoding="async"
        onLoad={() => setLoaded(true)}
      />
    </button>
  );
}

export default function Gallery({ photos, hasMore, loading, started, error, isOwner, onLoadMore, onOpen }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => setWidth(Math.floor(el.clientWidth));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const target = width < 600 ? 190 : width < 1100 ? 240 : 290;
  const { rows, withheld } = useMemo(
    () => justify(photos.map((p) => p.width / p.height), width, target, GAP, hasMore),
    [photos, width, target, hasMore],
  );

  // A new observer each time loading ends: it reports the sentinel's current position straight
  // away, so a screen that is still not full keeps pulling pages until it is.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasMore || loading || error) return;
    const io = new IntersectionObserver((entries) => entries[0]?.isIntersecting && onLoadMore(), { rootMargin: "1400px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, loading, error, photos.length, onLoadMore]);

  return (
    <div ref={box} className="gallery">
      {rows.map((row) => (
        <div className="row" key={photos[row[0].index].id} style={{ gap: GAP }}>
          {row.map((cell) => (
            <Tile
              key={photos[cell.index].id}
              photo={photos[cell.index]}
              width={cell.width}
              height={cell.height}
              onOpen={() => onOpen(cell.index)}
            />
          ))}
        </div>
      ))}

      {started && photos.length === 0 && !error && (
        <p className="empty">{isOwner ? "No photos yet. Use Upload to add the first one." : "No photos yet."}</p>
      )}

      {hasMore && <div ref={sentinel} className="sentinel" aria-hidden="true" />}
      {loading && (
        <p className="status" role="status">
          Loading{photos.length ? " more" : ""}…
        </p>
      )}
      {error && (
        <p className="status error" role="alert">
          {error}{" "}
          <button type="button" className="link" onClick={onLoadMore}>
            Try again
          </button>
        </p>
      )}
      {!hasMore && photos.length > 0 && withheld === 0 && <p className="status end">That’s everything.</p>}
    </div>
  );
}
