import { ActionIcon, Text, Tooltip } from "@mantine/core";
import { IconCopy, IconTrash } from "@tabler/icons-react";
import type { ScreenshotEntry } from "../../services/screenshotService";
import classes from "./ScreenshotsView.module.css";

interface Props {
  entry: ScreenshotEntry;
  thumbUrl: string;
  onCopyPath: (path: string) => void;
  onDelete: (id: string) => void;
  onOpen: (entry: ScreenshotEntry) => void;
  deleting?: boolean;
  onAnimationEnd?: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const val = bytes / Math.pow(1024, i);
  return `${val.toFixed(i > 1 ? 1 : 0)} ${units[i]}`;
}

function formatDate(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ScreenshotItemRow({ entry, thumbUrl, onCopyPath, onDelete, onOpen, deleting, onAnimationEnd }: Props) {
  return (
    <div
      className={classes.screenshotItem}
      data-deleting={deleting || undefined}
      onAnimationEnd={deleting ? onAnimationEnd : undefined}
      onClick={() => onOpen(entry)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === "Enter" && onOpen(entry)}
    >
      {thumbUrl ? (
        <img
          src={thumbUrl}
          alt={entry.filename}
          className={classes.thumb}
          loading="lazy"
        />
      ) : (
        <div className={classes.thumb} />
      )}

      <div className={classes.info}>
        <Text size="sm" fw={500} truncate>
          {entry.filename}
        </Text>
        <Text size="xs" c="dimmed">
          {formatBytes(entry.size)} &middot; {formatDate(entry.createdAt)}
        </Text>
      </div>

      <div className={classes.actions} onClick={(e) => e.stopPropagation()}>
        <Tooltip label="Copy path">
          <ActionIcon variant="subtle" size="sm" onClick={() => onCopyPath(entry.path)}>
            <IconCopy size={14} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label="Delete">
          <ActionIcon variant="subtle" size="sm" color="red" onClick={() => onDelete(entry.id)}>
            <IconTrash size={14} />
          </ActionIcon>
        </Tooltip>
      </div>
    </div>
  );
}
