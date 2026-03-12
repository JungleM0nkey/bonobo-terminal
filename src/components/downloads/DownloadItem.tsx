import { ActionIcon, Badge, Group, Progress, Stack, Text, Tooltip } from "@mantine/core";
import { IconPlayerPause, IconPlayerPlay, IconX, IconCheck, IconAlertTriangle } from "@tabler/icons-react";
import type { DownloadItem as DLItem } from "../../types/downloads";
import classes from "./DownloadsView.module.css";

interface Props {
  item: DLItem;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onCancel: (id: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const val = bytes / Math.pow(1024, i);
  return `${val.toFixed(i > 1 ? 1 : 0)} ${units[i]}`;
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

const statusColor: Record<DLItem["status"], string> = {
  queued: "gray",
  downloading: "blue",
  paused: "yellow",
  complete: "green",
  error: "red",
};

export function DownloadItemRow({ item, onPause, onResume, onCancel }: Props) {
  const isActive = item.status === "downloading" || item.status === "queued";
  const isPaused = item.status === "paused";
  const isDone = item.status === "complete";
  const isError = item.status === "error";

  return (
    <div className={classes.downloadItem}>
      <Group justify="space-between" mb={4}>
        <Text size="sm" fw={500} truncate style={{ flex: 1 }}>
          {item.filename}
        </Text>
        <Badge size="xs" color={statusColor[item.status]} variant="light">
          {item.status}
        </Badge>
      </Group>

      {(isActive || isPaused) && (
        <Progress
          value={item.percent}
          size="sm"
          color={isPaused ? "yellow" : "blue"}
          animated={isActive}
          mb={4}
        />
      )}

      <Group justify="space-between">
        <Stack gap={0}>
          {(isActive || isPaused) && (
            <Text size="xs" c="dimmed">
              {formatBytes(item.downloaded)} / {item.total > 0 ? formatBytes(item.total) : "?"}
              {isActive && item.speed > 0 && ` \u00B7 ${formatSpeed(item.speed)}`}
              {isActive && item.speed > 0 && item.total > 0 && (() => {
                const etaSeconds = Math.ceil((item.total - item.downloaded) / item.speed);
                return ` \u00B7 ${formatEta(etaSeconds)}`;
              })()}
            </Text>
          )}
          {isDone && (
            <>
              <Group gap={4}>
                <IconCheck size={12} color="var(--mantine-color-green-6)" />
                <Text size="xs" c="dimmed">
                  {formatBytes(item.total)}
                </Text>
              </Group>
              {item.path && (
                <Text size="xs" c="dimmed" truncate maw={260}>
                  {item.path}
                </Text>
              )}
            </>
          )}
          {isError && (
            <Group gap={4}>
              <IconAlertTriangle size={12} color="var(--mantine-color-red-6)" />
              <Text size="xs" c="red">
                {item.error ?? "Download failed"}
              </Text>
            </Group>
          )}
        </Stack>

        <Group gap={4}>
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
        </Group>
      </Group>
    </div>
  );
}
