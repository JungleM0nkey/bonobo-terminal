import { type MutableRefObject, useCallback, useEffect, useRef, useState } from "react";
import { ActionIcon, Group, Modal, Text, Tooltip } from "@mantine/core";
import { IconCamera, IconCopy, IconMinus, IconPlus, IconRestore, IconTrash } from "@tabler/icons-react";
import { useScreenshots } from "../../hooks/useScreenshots";
import type { ScreenshotEntry } from "../../services/screenshotService";
import { fetchThumbBlobUrl } from "../../services/screenshotService";
import { ScreenshotItemRow } from "./ScreenshotItem";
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

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const val = bytes / Math.pow(1024, i);
  return `${val.toFixed(i > 1 ? 1 : 0)} ${units[i]}`;
}

export function ScreenshotsView({ onRefreshRef, onHandleRef, onCountChange }: Props) {
  const { screenshots, thumbUrls, refresh, remove, removeAll, totalSize } = useScreenshots();
  const [viewerEntry, setViewerEntry] = useState<ScreenshotEntry | null>(null);
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [toastVisible, setToastVisible] = useState(false);
  const [deletingSet, setDeletingSet] = useState<Set<string>>(new Set());
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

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

  const handleCopyPath = useCallback(async (path: string) => {
    try {
      await navigator.clipboard.writeText(path);
      showToast(`Path copied: ${path}`);
    } catch {
      // Clipboard write may fail without user gesture
    }
  }, [showToast]);

  const handleOpen = useCallback(async (entry: ScreenshotEntry) => {
    setViewerEntry(entry);
    setViewerOpen(true);
    const existing = thumbUrls[entry.id];
    if (existing) {
      setViewerUrl(existing);
    } else {
      const url = await fetchThumbBlobUrl(entry.id);
      setViewerUrl(url);
    }
  }, [thumbUrls]);

  const [viewerScale, setViewerScale] = useState(1);
  const [viewerTranslate, setViewerTranslate] = useState({ x: 0, y: 0 });
  const dragState = useRef<{ startX: number; startY: number; startTx: number; startTy: number } | null>(null);

  const handleClose = useCallback(() => {
    // Only close the modal — keep entry/url alive for the close animation.
    // onTransitionEnd below clears the data after the animation finishes.
    setViewerOpen(false);
  }, []);

  const handleTransitionEnd = useCallback(() => {
    if (!viewerOpen) {
      setViewerEntry(null);
      setViewerUrl(null);
      setViewerScale(1);
      setViewerTranslate({ x: 0, y: 0 });
    }
  }, [viewerOpen]);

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
          </Group>
        </div>
      )}
      <div className={classes.list}>
        {screenshots.length === 0 ? (
          <div className={classes.empty}>
            <IconCamera size={32} color="var(--mantine-color-dimmed)" />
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
      </div>

      <Modal
        opened={viewerOpen}
        onClose={handleClose}
        onTransitionEnd={handleTransitionEnd}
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
        padding="sm"
        classNames={{ body: classes.viewerBody, title: classes.viewerTitle }}
      >
        {viewerUrl && (
          <div
            className={classes.viewerContainer}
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
    </div>
  );
}
