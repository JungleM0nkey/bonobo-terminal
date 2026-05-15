import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ActionIcon, FloatingWindow, Tooltip } from "@bonobo/ui";
import {
  IconCamera,
  IconCopy,
  IconMinus,
  IconPencil,
  IconPlus,
  IconRestore,
  IconTrash,
} from "@tabler/icons-react";
import { useUIStore } from "../../stores/uiStore.js";
import { useScreenshots } from "../../hooks/system/useScreenshots.js";
import { copyText, fetchFullBlobUrl } from "../../services/screenshotService.js";
import { AnnotationCanvas } from "./AnnotationCanvas.js";
import { bottomLeftMinimizedAnchor } from "../../utils/floatingWindow.js";
import classes from "./FloatingScreenshotViewer.module.css";

export function FloatingScreenshotViewer() {
  const viewerEntry = useUIStore((s) => s.screenshotViewerEntry);
  const closeViewer = useUIStore((s) => s.closeScreenshotViewer);
  const showToast = useUIStore((s) => s.showToast);
  const { refresh, remove } = useScreenshots();

  const [viewerUrl, setViewerUrl] = useState<string | null>(null);
  const [scale, setScale] = useState(1);
  const [translate, setTranslate] = useState({ x: 0, y: 0 });
  const [annotatingUrl, setAnnotatingUrl] = useState<string | null>(null);
  const [annotatingEntry, setAnnotatingEntry] = useState<typeof viewerEntry>(null);

  const blobUrlRef = useRef<string | null>(null);
  const annotBlobUrlRef = useRef<string | null>(null);
  const dragState = useRef<{ startX: number; startY: number; startTx: number; startTy: number } | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!viewerEntry) {
      setViewerUrl(null);
      setScale(1);
      setTranslate({ x: 0, y: 0 });
      return;
    }

    const loadUrl = async () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }

      // Always fetch full-resolution — the cached thumbUrls cap at 400px
      // (sharp resize) so zooming or annotating off them looked pixelated.
      const url = await fetchFullBlobUrl(viewerEntry.id);
      if (isMountedRef.current) {
        setViewerUrl(url);
        blobUrlRef.current = url;
      }
    };

    loadUrl();
  }, [viewerEntry]);

  useEffect(() => {
    return () => {
      if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
      if (annotBlobUrlRef.current) URL.revokeObjectURL(annotBlobUrlRef.current);
    };
  }, []);

  const handleClose = useCallback(() => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    setViewerUrl(null);
    setScale(1);
    setTranslate({ x: 0, y: 0 });
    closeViewer();
  }, [closeViewer]);

  const handleCopyPath = useCallback(async () => {
    if (!viewerEntry) return;
    const ok = await copyText(viewerEntry.path);
    showToast(
      ok ? `Path copied: ${viewerEntry.path}` : `Failed to copy path: ${viewerEntry.path}`,
    );
  }, [viewerEntry, showToast]);

  const handleDelete = useCallback(async () => {
    if (!viewerEntry) return;
    await remove(viewerEntry.id);
    handleClose();
  }, [viewerEntry, remove, handleClose]);

  const handleAnnotate = useCallback(async () => {
    if (!viewerEntry) return;
    if (annotBlobUrlRef.current) {
      URL.revokeObjectURL(annotBlobUrlRef.current);
      annotBlobUrlRef.current = null;
    }
    // Annotator must edit the full-res original — otherwise the saved
    // annotation gets baked onto a 400px thumb and loses fidelity.
    const url = await fetchFullBlobUrl(viewerEntry.id);
    if (isMountedRef.current) {
      setAnnotatingUrl(url);
      setAnnotatingEntry(viewerEntry);
      annotBlobUrlRef.current = url;
    }
  }, [viewerEntry]);

  const releaseAnnotatingUrl = useCallback(() => {
    if (annotBlobUrlRef.current) {
      URL.revokeObjectURL(annotBlobUrlRef.current);
      annotBlobUrlRef.current = null;
    }
    setAnnotatingUrl(null);
    setAnnotatingEntry(null);
  }, []);

  const handleAnnotationSave = useCallback(
    async (annotatedBlob: Blob) => {
      const entry = annotatingEntry;
      releaseAnnotatingUrl();
      if (!entry) return;
      try {
        const formData = new FormData();
        formData.append("file", annotatedBlob, entry.filename);
        const res = await fetch("/api/screenshots", {
          method: "POST",
          body: formData,
        });
        if (!res.ok) throw new Error("Failed to save annotated screenshot");
        refresh();
        showToast("Annotated screenshot saved");
      } catch {
        showToast("Failed to save annotated screenshot");
      }
    },
    [annotatingEntry, releaseAnnotatingUrl, refresh, showToast],
  );

  const handleAnnotationCancel = useCallback(() => {
    releaseAnnotatingUrl();
  }, [releaseAnnotatingUrl]);

  const zoomIn = useCallback(() => setScale((s) => Math.min(5, s * 1.25)), []);
  const zoomOut = useCallback(() => setScale((s) => Math.max(0.2, s / 1.25)), []);
  const zoomReset = useCallback(() => { setScale(1); setTranslate({ x: 0, y: 0 }); }, []);

  if (!viewerEntry) return null;

  return createPortal(
    <>
      <FloatingWindow
        className="bonoboFloating"
        title={viewerEntry.filename}
        titleIcon={<IconCamera size={13} stroke={1.5} />}
        initialPos={{ left: 120, top: 80 }}
        onClose={handleClose}
        minimizedAnchor={bottomLeftMinimizedAnchor}
        headerExtras={
          <>
            <Tooltip label="Zoom in">
              <ActionIcon variant="subtle" size="xs" onClick={zoomIn} className={classes.fwBtn}>
                <IconPlus size={12} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label="Zoom out">
              <ActionIcon variant="subtle" size="xs" onClick={zoomOut} className={classes.fwBtn}>
                <IconMinus size={12} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label="Reset zoom">
              <ActionIcon
                variant="subtle"
                size="xs"
                onClick={zoomReset}
                className={classes.fwBtn}
                disabled={scale === 1 && translate.x === 0 && translate.y === 0}
              >
                <IconRestore size={12} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label="Copy path">
              <ActionIcon variant="subtle" size="xs" onClick={handleCopyPath} className={classes.fwBtn}>
                <IconCopy size={12} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label="Annotate">
              <ActionIcon variant="subtle" size="xs" onClick={handleAnnotate} className={classes.fwBtn}>
                <IconPencil size={12} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label="Delete">
              <ActionIcon variant="subtle" size="xs" color="red" onClick={handleDelete} className={classes.fwBtn}>
                <IconTrash size={12} />
              </ActionIcon>
            </Tooltip>
          </>
        }
      >
        <div
          className={`${classes.viewerContainer} bonobo-scrollbar bonobo-scrollbar-thin`}
          data-dragging={dragState.current ? "" : undefined}
          onWheel={(e) => {
            e.stopPropagation();
            const delta = e.deltaY > 0 ? 1 / 1.1 : 1.1;
            setScale((s) => Math.min(5, Math.max(0.2, s * delta)));
          }}
          onMouseDown={(e) => {
            if (scale <= 1) return;
            e.preventDefault();
            dragState.current = {
              startX: e.clientX,
              startY: e.clientY,
              startTx: translate.x,
              startTy: translate.y,
            };
          }}
          onMouseMove={(e) => {
            if (!dragState.current) return;
            setTranslate({
              x: dragState.current.startTx + (e.clientX - dragState.current.startX),
              y: dragState.current.startTy + (e.clientY - dragState.current.startY),
            });
          }}
          onMouseUp={() => { dragState.current = null; }}
          onMouseLeave={() => { dragState.current = null; }}
        >
          {viewerUrl && (
            <img
              src={viewerUrl}
              alt={viewerEntry.filename}
              className={classes.viewerImage}
              style={{ transform: `translate(${translate.x}px, ${translate.y}px) scale(${scale})` }}
              draggable={false}
            />
          )}
        </div>
      </FloatingWindow>

      {annotatingUrl && annotatingEntry && (
        <AnnotationCanvas
          imageUrl={annotatingUrl}
          onSave={handleAnnotationSave}
          onCancel={handleAnnotationCancel}
        />
      )}
    </>,
    document.body,
  );
}