import { type MutableRefObject, useCallback, useEffect, useState } from "react";
import { Modal, Text } from "@mantine/core";
import { IconCamera } from "@tabler/icons-react";
import { useScreenshots } from "../../hooks/useScreenshots";
import type { ScreenshotEntry } from "../../services/screenshotService";
import { fetchThumbBlobUrl } from "../../services/screenshotService";
import { ScreenshotItemRow } from "./ScreenshotItem";
import classes from "./ScreenshotsView.module.css";

interface Props {
  onRefreshRef?: MutableRefObject<(() => void) | null>;
}

export function ScreenshotsView({ onRefreshRef }: Props) {
  const { screenshots, thumbUrls, refresh, remove } = useScreenshots();
  const [viewerEntry, setViewerEntry] = useState<ScreenshotEntry | null>(null);
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);

  useEffect(() => {
    if (onRefreshRef) onRefreshRef.current = refresh;
    return () => {
      if (onRefreshRef) onRefreshRef.current = null;
    };
  }, [onRefreshRef, refresh]);

  const handleCopyPath = useCallback(async (path: string) => {
    try {
      await navigator.clipboard.writeText(path);
    } catch {
      // Clipboard write may fail without user gesture
    }
  }, []);

  const handleOpen = useCallback(async (entry: ScreenshotEntry) => {
    setViewerEntry(entry);
    // Use existing thumb URL if available, otherwise fetch fresh
    const existing = thumbUrls[entry.id];
    if (existing) {
      setViewerUrl(existing);
    } else {
      const url = await fetchThumbBlobUrl(entry.id);
      setViewerUrl(url);
    }
  }, [thumbUrls]);

  const handleClose = useCallback(() => {
    setViewerEntry(null);
    setViewerUrl(null);
  }, []);

  return (
    <div className={classes.container}>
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
              onDelete={remove}
              onOpen={handleOpen}
            />
          ))
        )}
      </div>

      <Modal
        opened={viewerEntry !== null}
        onClose={handleClose}
        title={viewerEntry?.filename}
        size="xl"
        centered
        padding="sm"
        classNames={{ body: classes.viewerBody }}
      >
        {viewerUrl && (
          <img
            src={viewerUrl}
            alt={viewerEntry?.filename}
            className={classes.viewerImage}
          />
        )}
      </Modal>
    </div>
  );
}
