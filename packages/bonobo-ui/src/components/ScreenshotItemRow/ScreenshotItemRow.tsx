import { ActionIcon, Text, Tooltip } from "@mantine/core";
import { IconCopy, IconTrash } from "@tabler/icons-react";
import type { ScreenshotEntry } from "../../types/screenshots";
import { formatBytes, formatDate } from "../../utils/formatters";
import classes from "./ScreenshotsView.module.css";

export interface ScreenshotItemRowProps {
  entry: ScreenshotEntry;
  thumbUrl: string;
  onCopyPath: (path: string) => void;
  onDelete: (id: string) => void;
  onOpen: (entry: ScreenshotEntry) => void;
  deleting?: boolean;
  onAnimationEnd?: () => void;
}

export function ScreenshotItemRow({ entry, thumbUrl, onCopyPath, onDelete, onOpen, deleting, onAnimationEnd }: ScreenshotItemRowProps) {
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
