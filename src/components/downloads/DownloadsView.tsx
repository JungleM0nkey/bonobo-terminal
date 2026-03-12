import { useState } from "react";
import { ActionIcon, Text, Tooltip } from "@mantine/core";
import { IconDownload, IconPlus } from "@tabler/icons-react";
import { useDownloads } from "../../hooks/useDownloads";
import { DownloadItemRow } from "./DownloadItem";
import { AddDownloadModal } from "./AddDownloadModal";
import classes from "./DownloadsView.module.css";

export function DownloadsView() {
  const { downloads, start, pause, resume, cancel } = useDownloads();
  const [modalOpen, setModalOpen] = useState(false);

  const handleAdd = async (url: string, filename?: string) => {
    try {
      await start(url, filename);
    } catch {
      // Could add a toast here in the future
    }
  };

  return (
    <div className={classes.container}>
      <div className={classes.header}>
        <Text size="sm" fw={500}>Downloads</Text>
        <Tooltip label="Add download">
          <ActionIcon variant="subtle" size="sm" onClick={() => setModalOpen(true)}>
            <IconPlus size={14} />
          </ActionIcon>
        </Tooltip>
      </div>

      <div className={classes.list}>
        {downloads.length === 0 ? (
          <div className={classes.empty}>
            <IconDownload size={32} color="var(--mantine-color-dimmed)" />
            <Text size="sm" c="dimmed">No downloads</Text>
            <Text size="xs" c="dimmed">Use the + button or /download command</Text>
          </div>
        ) : (
          [...downloads].sort((a, b) => {
            const order: Record<string, number> = { downloading: 0, queued: 0, paused: 1, error: 2, complete: 3 };
            return (order[a.status] ?? 4) - (order[b.status] ?? 4);
          }).map((item) => (
            <DownloadItemRow
              key={item.id}
              item={item}
              onPause={pause}
              onResume={resume}
              onCancel={cancel}
            />
          ))
        )}
      </div>

      <AddDownloadModal
        opened={modalOpen}
        onClose={() => setModalOpen(false)}
        onSubmit={handleAdd}
      />
    </div>
  );
}
