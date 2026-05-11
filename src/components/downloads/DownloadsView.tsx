import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { Group, Text, Tooltip } from "@bonobo/ui";
import { IconAlertTriangle, IconDownload } from "@tabler/icons-react";
import { useDownloads } from "../../hooks/useDownloads";
import { useDownloadsHealth } from "../../hooks/useDownloadsHealth";
import { formatBytes, Scrollbar } from "@bonobo/ui";
import { fetchDumpContent } from "../../services/downloadService";
import { DownloadItemRow } from "./DownloadItem";
import { AddDownloadModal } from "./AddDownloadModal";
import { useUIStore } from "../../stores/uiStore.js";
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
  const { lastPersistError, isActive: persistErrorActive } = useDownloadsHealth();
  const openHtmlPreview = useUIStore((s) => s.openHtmlPreview);
  const activeItemId = useUIStore((s) => s.htmlPreviewContent?.sourceId ?? null);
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

  const handleOpenDump = useCallback(async (id: string, filename: string) => {
    try {
      const data = await fetchDumpContent(id);
      const isJsonFile = filename.toLowerCase().match(/\.(json|jsonl)$/);
      const content = isJsonFile ? JSON.stringify(data, null, 2) : String(data);
      const language = isJsonFile ? "json" : "text";
      openHtmlPreview(content, language, id, filename);
    } catch {
      // silently ignore fetch failures
    }
  }, [openHtmlPreview]);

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

  // Persist-error tooltip body. Keep terse — operators want to know "what
  // broke + when" and recover (free disk / fix permissions on
  // server/data/downloads.json). The cumulative count tells them whether
  // it's a single hiccup or a sustained outage.
  const persistTooltip = lastPersistError
    ? `${lastPersistError.message}\nFailed ${lastPersistError.count}× since process start\n${formatRelativeTime(lastPersistError.at)}\n\nDownload state isn't persisting. Check disk space and permissions on server/data/downloads.json.`
    : "";

  return (
    <div className={classes.container}>
      {toast && (
        <div className={classes.toast} data-visible={toastVisible || undefined}>
          {toast}
        </div>
      )}
      {persistErrorActive && lastPersistError && (
        <div className={classes.persistError}>
          <Tooltip label={persistTooltip} multiline w={320} withArrow position="bottom">
            <Group gap={6} className={classes.persistErrorInner}>
              <IconAlertTriangle size={12} stroke={2} />
              <Text size="xs" fw={600} className={classes.persistErrorLabel}>
                Persist error
              </Text>
              <Text size="xs" c="dimmed">
                · {lastPersistError.count}×
              </Text>
            </Group>
          </Tooltip>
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
      <Scrollbar className={classes.list}>
        {downloads.length === 0 ? (
          <div className={classes.empty}>
            <IconDownload size={32} color="var(--bonobo-color-dimmed)" />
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
              onOpenFile={handleOpenDump}
              active={activeItemId === item.id}
              deleting={deletingSet.has(item.id)}
              onAnimationEnd={() => handleDeleteAnimationDone(item.id)}
            />
          ))
        )}
      </Scrollbar>

      <AddDownloadModal
        opened={addModalOpen}
        onClose={() => onAddModalClose?.()}
        onSubmit={handleAdd}
      />
    </div>
  );
}

function formatRelativeTime(at: number): string {
  const deltaMs = Date.now() - at;
  if (deltaMs < 0) return "just now";
  const seconds = Math.floor(deltaMs / 1000);
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(at).toLocaleString();
}
