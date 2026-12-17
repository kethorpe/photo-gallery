import { useCallback, useEffect, useState } from "react";
import { deletePhoto, type Photo } from "./api";
import { authConfigured, getOwner, signOut, type Owner } from "./auth";
import Gallery from "./components/Gallery";
import Lightbox from "./components/Lightbox";
import SignIn from "./components/SignIn";
import UploadPanel from "./components/UploadPanel";
import { useFeed } from "./useFeed";

type Panel = "none" | "upload" | "signin";

// Where the "Back to resume" link goes. Absolute on purpose: on the gallery's own CloudFront
// address "/" would be the gallery, not the resume. Set VITE_RESUME_URL to point elsewhere.
const RESUME_URL = (import.meta.env.VITE_RESUME_URL as string | undefined) || "https://tedthorpe.com/";

export default function App() {
  const feed = useFeed();
  const [owner, setOwner] = useState<Owner | null>(null);
  const [panel, setPanel] = useState<Panel>("none");
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    void getOwner().then(setOwner);
  }, []);

  const onOwner = (o: Owner | null) => {
    setOwner(o);
    setPanel(o ? "upload" : "none");
  };

  const handleDelete = useCallback(
    async (photo: Photo) => {
      await deletePhoto(photo.id);
      feed.remove(photo.id);
      // Stay in the lightbox on the neighbour if there is one, otherwise close it.
      setOpen((i) => (i === null ? null : feed.photos.length <= 1 ? null : Math.min(i, feed.photos.length - 2)));
    },
    [feed],
  );

  return (
    <>
      <header className="top">
        <a className="back" href={RESUME_URL}>
          <span aria-hidden="true">←</span> Back to resume
        </a>
        <h1>Photographs</h1>
        <nav aria-label="Owner">
          {owner ? (
            <>
              <button type="button" className="link" aria-expanded={panel === "upload"} onClick={() => setPanel(panel === "upload" ? "none" : "upload")}>
                Upload
              </button>
              <button
                type="button"
                className="link"
                onClick={() => {
                  signOut();
                  setOwner(null);
                  setPanel("none");
                }}
              >
                Sign out
              </button>
            </>
          ) : (
            authConfigured && (
              <button type="button" className="link" aria-expanded={panel === "signin"} onClick={() => setPanel(panel === "signin" ? "none" : "signin")}>
                Owner sign in
              </button>
            )
          )}
        </nav>
      </header>

      {panel === "upload" && owner && <UploadPanel onUploaded={feed.prepend} />}
      {panel === "signin" && !owner && <SignIn onOwner={onOwner} onCancel={() => setPanel("none")} />}

      <main>
        <Gallery
          photos={feed.photos}
          hasMore={feed.hasMore}
          loading={feed.loading}
          started={feed.started}
          error={feed.error}
          isOwner={Boolean(owner)}
          onLoadMore={feed.loadMore}
          onOpen={setOpen}
        />
      </main>

      {open !== null && feed.photos[open] && (
        <Lightbox
          photos={feed.photos}
          index={open}
          isOwner={Boolean(owner)}
          hasMore={feed.hasMore}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
          onNeedMore={feed.loadMore}
          onDelete={handleDelete}
        />
      )}
    </>
  );
}
