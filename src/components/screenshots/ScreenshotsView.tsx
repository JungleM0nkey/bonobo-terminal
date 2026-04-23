import { type MutableRefObject, useCallback, useEffect, useRef, useState } from "react";
import { ActionIcon, Group, Text, Tooltip } from "@bonobo/ui";
import { IconCamera, IconFolderShare } from "@tabler/icons-react";
import { useScreenshots } from "../../hooks/useScreenshots";
import type { ScreenshotEntry } from "../../services/screenshotService";
import { exportScreenshotsToFolder } from "../../services/screenshotService";
import { formatBytes, Scrollbar } from "@bonobo/ui";
import { ScreenshotItemRow } from "./ScreenshotItem";
import classes from "./ScreenshotsView.module.css";
import { useUIStore } from "../../stores/uiStore.js";

export interface ScreenshotsRefHandle {
  refresh: () => void;
  removeAll: () => Promise<void>;
  exportAll: () => Promise<void>;
}

interface Props {
  onRefreshRef?: MutableRefObject<(() => void) | null>;
  onHandleRef?: MutableRefObject<ScreenshotsRefHandle | null>;
  onCountChange?: (count: number) => void;
}

export function ScreenshotsView({ onRefreshRef, onHandleRef, onCountChange }: Props) {
  const { screenshots, thumbUrls, refresh, remove, removeAll, totalSize } = useScreenshots();
  const openScreenshotViewer = useUIStore((s) => s.openScreenshotViewer);
  const [toast, setToast] = useState<string | null>(null);
  const [toastVisible, setToastVisible] = useState(false);
  const [deletingSet, setDeletingSet] = useState<Set<string>>(new Set());
  const [exportProgress, setExportProgress] = useState<{ current: number; total: number } | null>(null);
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
    onCountChange?.(screenshots.length);
  }, [screenshots.length, onCountChange]);

  useEffect(() => {
    return () => {
      clearTimeout(toastTimer.current);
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

  const handleOpen = useCallback((entry: ScreenshotEntry) => {
    openScreenshotViewer(entry);
  }, [openScreenshotViewer]);

  const handleAnimatedDelete = useCallback((id: string) => {
    setDeletingSet((prev) => new Set(prev).add(id));
    remove(id);
  }, [remove]);

  const handleDeleteAnimationDone = useCallback((id: string) => {
    setDeletingSet((prev) => { const next = new Set(prev); next.delete(id); return next; });
  }, []);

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
      if (err instanceof Error && err.name === "AbortError") return;
      if (err instanceof Error && err.message.includes("not supported")) {
        showToast("Export requires a Chromium-based browser");
      } else {
        showToast(`Export failed: ${err instanceof Error ? err.message : "unknown error"}`);
      }
    }
  }, [screenshots, showToast]);

  useEffect(() => {
    if (onHandleRef) onHandleRef.current = { refresh, removeAll, exportAll: handleExportAll };
    return () => {
      if (onHandleRef) onHandleRef.current = null;
    };
  }, [onHandleRef, refresh, removeAll, handleExportAll]);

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
    </div>
  );
}