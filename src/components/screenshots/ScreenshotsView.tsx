import { type MutableRefObject, useCallback, useEffect, useRef, useState } from "react";
import { ActionIcon, Group, Text, Tooltip } from "@bonobo/ui";
import { Modal } from "@bonobo/ui";
import { IconCamera, IconCopy, IconFolderShare, IconMinus, IconPencil, IconPlus, IconRestore, IconTrash } from "@tabler/icons-react";
import { useScreenshots } from "../../hooks/useScreenshots";
import type { ScreenshotEntry } from "../../services/screenshotService";
import { fetchThumbBlobUrl, exportScreenshotsToFolder } from "../../services/screenshotService";
import { apiFetch } from "../../services/api";
import { formatBytes, Scrollbar } from "@bonobo/ui";
import { ScreenshotItemRow } from "./ScreenshotItem";
import { AnnotationCanvas } from "./AnnotationCanvas";
import classes from "./ScreenshotsView.module.css";

export interface ScreenshotsRefHandle {
  refresh: () => void;
  removeAll: () => Promise<void>;
}

interface Props {
  onRefreshRef?: MutableRefObject<(() => void) | null>;
  onHandleRef?: MutableRefObject<ScreenshotsRefHandle | null>;
  onCountChange?: (count: number) => void;
}

export function ScreenshotsView({ onRefreshRef, onHandleRef, onCountChange }: Props) {
  const { screenshots, thumbUrls, refresh, remove, removeAll, totalSize } = useScreenshots();
  const [viewerEntry, setViewerEntry] = useState<ScreenshotEntry | null>(null);
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [toastVisible, setToastVisible] = useState(false);
  const [deletingSet, setDeletingSet] = useState<Set<string>>(new Set());
  const [exportProgress, setExportProgress] = useState<{ current: number; total: number } | null>(null);
  const [annotatingEntry, setAnnotatingEntry] = useState<ScreenshotEntry | null>(null);
  const [annotatingUrl, setAnnotatingUrl] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const viewerBlobUrlRef = useRef<string | null>(null);
  const annotatingBlobUrlRef = useRef<string | null>(null);

  const showToast = useCallback((text: string) => {
    clearTimeout(toastTimer.current);
    setToast(text);
    setToastVisible(true);
    toastTimer.current = setTimeout(() => {
      setToastVisible(false);
      setTimeout(() => setToast(null), 150);
    }, 2000);
  }, []);

  useEffect(() => {
    if (onRefreshRef) onRefreshRef.current = refresh;
    return () => {
      if (onRefreshRef) onRefreshRef.current = null;
    };
  }, [onRefreshRef, refresh]);

  useEffect(() => {
    if (onHandleRef) onHandleRef.current = { refresh, removeAll };
    return () => {
      if (onHandleRef) onHandleRef.current = null;
    };
  }, [onHandleRef, refresh, removeAll]);

  useEffect(() => {
    onCountChange?.(screenshots.length);
  }, [screenshots.length, onCountChange]);

  useEffect(() => {
    return () => {
      clearTimeout(toastTimer.current);
      if (viewerBlobUrlRef.current) URL.revokeObjectURL(viewerBlobUrlRef.current);
      if (annotatingBlobUrlRef.current) URL.revokeObjectURL(annotatingBlobUrlRef.current);
    };
  }, []);

  const handleCopyPath = useCallback(async (path: string) => {
    try {
      await navigator.clipboard.writeText(path);
      showToast(`Path copied: ${path}`);
    } catch {
      // Clipboard write may fail without user gesture
    }
  }, [showToast]);

  const handleOpen = useCallback(async (entry: ScreenshotEntry) => {
    // Revoke prior fresh-fetch blob (if any). Cached thumbUrls are owned by
    // useScreenshots and must not be revoked here.
    if (viewerBlobUrlRef.current) {
      URL.revokeObjectURL(viewerBlobUrlRef.current);
      viewerBlobUrlRef.current = null;
    }
    setViewerEntry(entry);
    setViewerOpen(true);
    const existing = thumbUrls[entry.id];
    if (existing) {
      setViewerUrl(existing);
      // ref stays null — we don't own the cached URL
    } else {
      const url = await fetchThumbBlobUrl(entry.id);
      setViewerUrl(url);
      viewerBlobUrlRef.current = url;
    }
  }, [thumbUrls]);

  const [viewerScale, setViewerScale] = useState(1);
  const [viewerTranslate, setViewerTranslate] = useState({ x: 0, y: 0 });
  const dragState = useRef<{ startX: number; startY: number; startTx: number; startTy: number } | null>(null);

  const handleClose = useCallback(() => {
    if (viewerBlobUrlRef.current) {
      URL.revokeObjectURL(viewerBlobUrlRef.current);
      viewerBlobUrlRef.current = null;
    }
    setViewerOpen(false);
    setViewerUrl(null);
    setViewerEntry(null);
  }, []);

  /** Start delete animation for a screenshot in the list */
  const handleAnimatedDelete = useCallback((id: string) => {
    setDeletingSet((prev) => new Set(prev).add(id));
    remove(id);
  }, [remove]);

  /** Called when delete animation finishes — clean up the set */
  const handleDeleteAnimationDone = useCallback((id: string) => {
    setDeletingSet((prev) => { const next = new Set(prev); next.delete(id); return next; });
  }, []);

  const handleViewerDelete = useCallback(async () => {
    if (!viewerEntry) return;
    await remove(viewerEntry.id);
    handleClose();
  }, [viewerEntry, remove, handleClose]);

  const handleViewerCopy = useCallback(() => {
    if (!viewerEntry) return;
    handleCopyPath(viewerEntry.path);
  }, [viewerEntry, handleCopyPath]);

  const handleAnnotate = useCallback(async () => {
    if (!viewerEntry) return;
    // Revoke prior fresh-fetch (if any); cached URLs are not owned here.
    if (annotatingBlobUrlRef.current) {
      URL.revokeObjectURL(annotatingBlobUrlRef.current);
      annotatingBlobUrlRef.current = null;
    }
    const existing = thumbUrls[viewerEntry.id];
    if (existing) {
      setAnnotatingUrl(existing);
      setAnnotatingEntry(viewerEntry);
      // ref stays null — caller doesn't own cached URL
    } else {
      const url = await fetchThumbBlobUrl(viewerEntry.id);
      setAnnotatingUrl(url);
      setAnnotatingEntry(viewerEntry);
      annotatingBlobUrlRef.current = url;
    }
  }, [viewerEntry, thumbUrls]);

  const releaseAnnotatingUrl = useCallback(() => {
    if (annotatingBlobUrlRef.current) {
      URL.revokeObjectURL(annotatingBlobUrlRef.current);
      annotatingBlobUrlRef.current = null;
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
        // apiFetch injects the Bearer token — raw fetch() would 401.
        const res = await apiFetch("/api/screenshots", {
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

  const handleExportAll = useCallback(async () => {
    try {
      const { exported, errors } = await exportScreenshotsToFolder(
        screenshots,
        (current, total) => setExportProgress({ current, total }),
      );
      setExportProgress(null);
      showToast(`Exported ${exported} screenshot${exported !== 1 ? "s" : ""}${errors > 0 ? ` (${errors} errors)` : ""}`);
    } catch (err) {
      setExportProgress(null);
      // User dismissed the directory picker — silent, not an error.
      if (err instanceof Error && err.name === "AbortError") return;
      if (err instanceof Error && err.message.includes("not supported")) {
        showToast("Export requires a Chromium-based browser");
      } else {
        showToast(`Export failed: ${err instanceof Error ? err.message : "unknown error"}`);
      }
    }
  }, [screenshots, showToast]);

  const zoomIn = useCallback(() => setViewerScale((s) => Math.min(5, s * 1.25)), []);
  const zoomOut = useCallback(() => setViewerScale((s) => Math.max(0.2, s / 1.25)), []);
  const zoomReset = useCallback(() => { setViewerScale(1); setViewerTranslate({ x: 0, y: 0 }); }, []);

  return (
    <div className={classes.container}>
      {toast && (
        <div className={classes.toast} data-visible={toastVisible || undefined}>
          {toast}
        </div>
      )}
      {screenshots.length > 0 && (
        <div className={classes.statsBar}>
          <Group gap={8}>
            <Text size="xs" c="dimmed">
              {screenshots.length} screenshot{screenshots.length !== 1 ? "s" : ""}
            </Text>
            <Text size="xs" c="dimmed">&middot;</Text>
            <Text size="xs" c="dimmed">{formatBytes(totalSize)}</Text>
            {exportProgress && (
              <>
                <Text size="xs" c="dimmed">&middot;</Text>
                <Text size="xs" c="teal">Exporting {exportProgress.current}/{exportProgress.total}...</Text>
              </>
            )}
          </Group>
          <Tooltip label="Export all to folder">
            <ActionIcon
              variant="subtle"
              size="sm"
              color="teal"
              onClick={handleExportAll}
              disabled={!!exportProgress}
              aria-label="Export all screenshots"
            >
              <IconFolderShare size={14} />
            </ActionIcon>
          </Tooltip>
        </div>
      )}
      <Scrollbar className={classes.list}>
        {screenshots.length === 0 ? (
          <div className={classes.empty}>
            <IconCamera size={32} color="var(--bonobo-color-dimmed)" />
            <Text size="sm" c="dimmed">No screenshots</Text>
            <Text size="xs" c="dimmed">Use /screenshot to capture the chat</Text>
          </div>
        ) : (
          screenshots.map((entry) => (
            <ScreenshotItemRow
              key={entry.id}
              entry={entry}
              thumbUrl={thumbUrls[entry.id] ?? ""}
              onCopyPath={handleCopyPath}
              onDelete={handleAnimatedDelete}
              onOpen={handleOpen}
              deleting={deletingSet.has(entry.id)}
              onAnimationEnd={() => handleDeleteAnimationDone(entry.id)}
            />
          ))
        )}
      </Scrollbar>

      <Modal
        opened={viewerOpen}
        onClose={handleClose}
        title={
          <Group gap={8}>
            <Text size="sm" fw={500} truncate>{viewerEntry?.filename}</Text>
            <Group gap={4} ml="auto">
              <Tooltip label="Zoom in">
                <ActionIcon variant="subtle" size="sm" onClick={zoomIn}>
                  <IconPlus size={14} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label="Zoom out">
                <ActionIcon variant="subtle" size="sm" onClick={zoomOut}>
                  <IconMinus size={14} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label="Reset zoom">
                <ActionIcon variant="subtle" size="sm" onClick={zoomReset} disabled={viewerScale === 1 && viewerTranslate.x === 0 && viewerTranslate.y === 0}>
                  <IconRestore size={14} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label="Copy path">
                <ActionIcon variant="subtle" size="sm" onClick={handleViewerCopy}>
                  <IconCopy size={14} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label="Annotate">
                <ActionIcon variant="subtle" size="sm" onClick={handleAnnotate}>
                  <IconPencil size={14} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label="Delete">
                <ActionIcon variant="subtle" size="sm" color="red" onClick={handleViewerDelete}>
                  <IconTrash size={14} />
                </ActionIcon>
              </Tooltip>
            </Group>
          </Group>
        }
        size="xl"
        centered
        classNames={{ body: classes.viewerBody }}
      >
        {viewerUrl && (
          <div
            className={`${classes.viewerContainer} bonobo-scrollbar bonobo-scrollbar-thin`}
            data-dragging={dragState.current ? "" : undefined}
            onWheel={(e) => {
              e.stopPropagation();
              const delta = e.deltaY > 0 ? 1 / 1.1 : 1.1;
              setViewerScale((s) => Math.min(5, Math.max(0.2, s * delta)));
            }}
            onMouseDown={(e) => {
              if (viewerScale <= 1) return;
              e.preventDefault();
              dragState.current = {
                startX: e.clientX,
                startY: e.clientY,
                startTx: viewerTranslate.x,
                startTy: viewerTranslate.y,
              };
            }}
            onMouseMove={(e) => {
              if (!dragState.current) return;
              setViewerTranslate({
                x: dragState.current.startTx + (e.clientX - dragState.current.startX),
                y: dragState.current.startTy + (e.clientY - dragState.current.startY),
              });
            }}
            onMouseUp={() => { dragState.current = null; }}
            onMouseLeave={() => { dragState.current = null; }}
          >
            <img
              src={viewerUrl}
              alt={viewerEntry?.filename}
              className={classes.viewerImage}
              style={{ transform: `translate(${viewerTranslate.x}px, ${viewerTranslate.y}px) scale(${viewerScale})` }}
              draggable={false}
            />
          </div>
        )}
      </Modal>

      {annotatingUrl && (
        <AnnotationCanvas
          imageUrl={annotatingUrl}
          onSave={handleAnnotationSave}
          onCancel={handleAnnotationCancel}
        />
      )}
    </div>
  );
}
