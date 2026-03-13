import { Text } from "@mantine/core";
import { IconDownload } from "@tabler/icons-react";
import { useDownloads } from "../../hooks/useDownloads";
import { DownloadItemRow } from "./DownloadItem";
import { AddDownloadModal } from "./AddDownloadModal";
import classes from "./DownloadsView.module.css";

interface Props {
  addModalOpen?: boolean;
  onAddModalClose?: () => void;
}

export function DownloadsView({ addModalOpen = false, onAddModalClose }: Props) {
  const { downloads, start, pause, resume, cancel } = useDownloads();

  const handleAdd = async (url: string, filename?: string) => {
    try {
      await start(url, filename);
    } catch (e) {
      console.debug("[DownloadsView] failed to start download:", e);
    }
  };

  return (
    <div className={classes.container}>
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
        opened={addModalOpen}
        onClose={() => onAddModalClose?.()}
        onSubmit={handleAdd}
      />
    </div>
  );
}
