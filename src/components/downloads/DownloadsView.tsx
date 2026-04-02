import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { Group, Loader, Modal, Text } from "@mantine/core";
import { IconDownload } from "@tabler/icons-react";
import { useDownloads } from "../../hooks/useDownloads";
import { formatBytes } from "../../utils/formatters";
import { fetchDumpContent } from "../../services/downloadService";
import { DownloadItemRow } from "./DownloadItem";
import { AddDownloadModal } from "./AddDownloadModal";
import classes from "./DownloadsView.module.css";

export interface DownloadsRefHandle {
  cancelAll: () => Promise<void>;
}

interface Props {
  addModalOpen?: boolean;
  onAddModalClose?: () => void;
  onHandleRef?: MutableRefObject<DownloadsRefHandle | null>;
  onCountChange?: (count: number) => void;
}

const statusOrder: Record<string, number> = { downloading: 0, queued: 0, paused: 1, error: 2, complete: 3 };

export function DownloadsView({ addModalOpen = false, onAddModalClose, onHandleRef, onCountChange }: Props) {
  const { downloads, start, pause, resume, cancel, cancelAll } = useDownloads();
  const [deletingSet, setDeletingSet] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<string | null>(null);
  const [toastVisible, setToastVisible] = useState(false);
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

  const handleCopyPath = useCallback(async (path: string) => {
    try {
      await navigator.clipboard.writeText(path);
      showToast(`Path copied: ${path}`);
    } catch {
      // Clipboard write may fail without user gesture
    }
  }, [showToast]);

  // --- Dump JSON viewer ---
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerTitle, setViewerTitle] = useState("");
  const [viewerContent, setViewerContent] = useState<string | null>(null);
  const [viewerLoading, setViewerLoading] = useState(false);

  const handleOpenDump = useCallback(async (id: string, filename: string) => {
    setViewerTitle(filename);
    setViewerContent(null);
    setViewerLoading(true);
    setViewerOpen(true);
    try {
      const data = await fetchDumpContent(id);
      setViewerContent(JSON.stringify(data, null, 2));
    } catch {
      setViewerContent("*Failed to load dump content*");
    } finally {
      setViewerLoading(false);
    }
  }, []);

  const handleCloseViewer = useCallback(() => setViewerOpen(false), []);
  const handleViewerTransitionEnd = useCallback(() => {
    if (!viewerOpen) { setViewerTitle(""); setViewerContent(null); }
  }, [viewerOpen]);

  const handleAdd = async (url: string, filename?: string) => {
    try {
      await start(url, filename);
    } catch (e) {
      console.debug("[DownloadsView] failed to start download:", e);
    }
  };

  // Expose handle ref for parent (clear all button)
  useEffect(() => {
    if (onHandleRef) onHandleRef.current = { cancelAll };
    return () => { if (onHandleRef) onHandleRef.current = null; };
  }, [onHandleRef, cancelAll]);

  useEffect(() => {
    onCountChange?.(downloads.length);
  }, [downloads.length, onCountChange]);

  const handleAnimatedDelete = useCallback((id: string) => {
    setDeletingSet((prev) => new Set(prev).add(id));
    cancel(id);
  }, [cancel]);

  const handleDeleteAnimationDone = useCallback((id: string) => {
    setDeletingSet((prev) => { const next = new Set(prev); next.delete(id); return next; });
  }, []);

  // Active downloads first (by status priority), then newest-first within each group
  const sorted = [...downloads]
    .map((d, i) => ({ d, i }))
    .sort((a, b) => {
      const statusDiff = (statusOrder[a.d.status] ?? 4) - (statusOrder[b.d.status] ?? 4);
      if (statusDiff !== 0) return statusDiff;
      return b.i - a.i; // newest (later insertion) first
    })
    .map(({ d }) => d);

  const totalBytes = downloads.reduce((sum, d) => sum + (d.total || 0), 0);

  return (
    <div className={classes.container}>
      {toast && (
        <div className={classes.toast} data-visible={toastVisible || undefined}>
          {toast}
        </div>
      )}
      {downloads.length > 0 && (
        <div className={classes.statsBar}>
          <Group gap={8}>
            <Text size="xs" c="dimmed">
              {downloads.length} download{downloads.length !== 1 ? "s" : ""}
            </Text>
            <Text size="xs" c="dimmed">&middot;</Text>
            <Text size="xs" c="dimmed">{formatBytes(totalBytes)}</Text>
          </Group>
        </div>
      )}
      <div className={classes.list}>
        {downloads.length === 0 ? (
          <div className={classes.empty}>
            <IconDownload size={32} color="var(--mantine-color-dimmed)" />
            <Text size="sm" c="dimmed">No downloads</Text>
            <Text size="xs" c="dimmed">Use the + button or /download command</Text>
          </div>
        ) : (
          sorted.map((item) => (
            <DownloadItemRow
              key={item.id}
              item={item}
              onPause={pause}
              onResume={resume}
              onCancel={handleAnimatedDelete}
              onCopyPath={handleCopyPath}
              onOpenDump={handleOpenDump}
              deleting={deletingSet.has(item.id)}
              onAnimationEnd={() => handleDeleteAnimationDone(item.id)}
            />
          ))
        )}
      </div>

      <AddDownloadModal
        opened={addModalOpen}
        onClose={() => onAddModalClose?.()}
        onSubmit={handleAdd}
      />

      {/* ── Dump JSON viewer modal ── */}
      <Modal
        opened={viewerOpen}
        onClose={handleCloseViewer}
        onTransitionEnd={handleViewerTransitionEnd}
        title={
          <Text size="sm" fw={500} truncate className={classes.viewerTitle}>
            {viewerTitle}
          </Text>
        }
        size="xl"
        centered
        padding="md"
        classNames={{ body: classes.viewerBody }}
      >
        <div className={classes.viewerContainer}>
          {viewerLoading ? (
            <div className={classes.viewerLoading}>
              <Loader size="sm" />
            </div>
          ) : viewerContent ? (
            <pre className={classes.jsonContent}>{viewerContent}</pre>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}
