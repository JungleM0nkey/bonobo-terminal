import { ActionIcon, Progress, Text, Tooltip } from "@mantine/core";
import {
  IconDownload, IconPlayerPause, IconPlayerPlay, IconX,
  IconCheck, IconAlertTriangle, IconClock, IconLoader2, IconCopy, IconBug,
} from "@tabler/icons-react";
import type { DownloadItem as DLItem } from "../../types/downloads";
import { formatBytes, formatDate } from "../../utils/formatters";
import classes from "./DownloadsView.module.css";

export interface DownloadItemRowProps {
  item: DLItem;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onCancel: (id: string) => void;
  onCopyPath: (path: string) => void;
  onOpenDump: (id: string, filename: string) => void;
  deleting?: boolean;
  onAnimationEnd?: () => void;
}

function formatSpeed(bytesPerSec: number): string {
  return `${formatBytes(bytesPerSec)}/s`;
}

function formatEta(seconds: number): string {
  if (seconds < 60) return "< 1m";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${m}m`;
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

function StatusIcon({ status, isDump }: { status: DLItem["status"]; isDump?: boolean }) {
  switch (status) {
    case "downloading": return <IconLoader2 size={18} />;
    case "queued": return <IconClock size={18} />;
    case "paused": return <IconPlayerPause size={18} />;
    case "complete": return isDump ? <IconBug size={18} /> : <IconCheck size={18} />;
    case "error": return <IconAlertTriangle size={18} />;
    default: return <IconDownload size={18} />;
  }
}

const badgeLabel: Record<DLItem["status"], string> = {
  queued: "queued",
  downloading: "dl",
  paused: "paused",
  complete: "done",
  error: "error",
};

/** Extract epoch-ms timestamp from dump filenames like `dump-95094cc0-1774959405844.json`. */
function parseDumpTimestamp(filename: string): number | null {
  const m = filename.match(/dump-[0-9a-f]+-(\d{13})\.json$/);
  return m ? Number(m[1]) : null;
}

function buildMeta(item: DLItem, isDump: boolean): string {
  const isActive = item.status === "downloading" || item.status === "queued";
  const parts: string[] = [];

  if (isActive || item.status === "paused") {
    parts.push(`${formatBytes(item.downloaded)} / ${item.total > 0 ? formatBytes(item.total) : "?"}`);
    if (isActive && item.speed > 0) parts.push(formatSpeed(item.speed));
    if (isActive && item.speed > 0 && item.total > 0) {
      parts.push(formatEta(Math.ceil((item.total - item.downloaded) / item.speed)));
    }
  } else if (item.status === "complete") {
    if (item.total > 0) parts.push(formatBytes(item.total));
    if (isDump) {
      const ts = parseDumpTimestamp(item.filename);
      if (ts) parts.push(formatDate(ts));
    } else {
      if (item.path) parts.push(item.path);
    }
  } else if (item.status === "error") {
    parts.push(item.error ?? "Download failed");
  }

  return parts.join(" \u00B7 ");
}

export function DownloadItemRow({ item, onPause, onResume, onCancel, onCopyPath, onOpenDump, deleting, onAnimationEnd }: DownloadItemRowProps) {
  const isActive = item.status === "downloading" || item.status === "queued";
  const isPaused = item.status === "paused";
  const isDone = item.status === "complete";
  const isError = item.status === "error";
  const isDump = item.url.startsWith("debug-dump://");
  const showProgress = isActive || isPaused;

  const clickable = isDump && isDone;

  return (
    <div
      className={classes.row}
      data-deleting={deleting || undefined}
      data-clickable={clickable || undefined}
      onClick={clickable ? () => onOpenDump(item.id, item.filename) : undefined}
      role={clickable ? "button" : undefined}
      tabIndex={clickable ? 0 : undefined}
      onKeyDown={clickable ? (e) => e.key === "Enter" && onOpenDump(item.id, item.filename) : undefined}
      onAnimationEnd={deleting ? onAnimationEnd : undefined}
    >
      <div className={classes.rowIcon} data-status={isDump && isDone ? "dump" : item.status}>
        <StatusIcon status={item.status} isDump={isDump} />
      </div>

      <div className={classes.rowInfo}>
        <Text size="sm" fw={500} truncate>
          {item.filename}
        </Text>
        <Text size="xs" c={isError ? "red" : "dimmed"} truncate>
          <span className={classes.badge} data-status={isDump && isDone ? "dump" : item.status}>
            {isDump && isDone ? "dump" : badgeLabel[item.status]}
          </span>
          {" "}
          {buildMeta(item, isDump)}
        </Text>
        {showProgress && (
          <Progress
            value={item.percent}
            size={4}
            color={isPaused ? "yellow" : "blue"}
            animated={isActive}
            className={classes.progressBar}
          />
        )}
      </div>

      <div className={classes.actions} onClick={(e) => e.stopPropagation()}>
        {isDone && item.path && (
          <Tooltip label="Copy path">
            <ActionIcon variant="subtle" size="sm" onClick={() => onCopyPath(item.path!)}>
              <IconCopy size={14} />
            </ActionIcon>
          </Tooltip>
        )}
        {isActive && (
          <Tooltip label="Pause">
            <ActionIcon variant="subtle" size="sm" onClick={() => onPause(item.id)}>
              <IconPlayerPause size={14} />
            </ActionIcon>
          </Tooltip>
        )}
        {isPaused && (
          <Tooltip label="Resume">
            <ActionIcon variant="subtle" size="sm" onClick={() => onResume(item.id)}>
              <IconPlayerPlay size={14} />
            </ActionIcon>
          </Tooltip>
        )}
        <Tooltip label={isDone || isError ? "Dismiss" : "Cancel"}>
          <ActionIcon variant="subtle" size="sm" color="red" onClick={() => onCancel(item.id)}>
            <IconX size={14} />
          </ActionIcon>
        </Tooltip>
      </div>
    </div>
  );
}
