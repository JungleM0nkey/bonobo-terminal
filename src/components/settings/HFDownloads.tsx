import { Paper, Text, Progress, Group, ActionIcon, Stack, Badge } from "@bonobo/ui";
import { IconX, IconPlayerPause, IconPlayerPlay } from "@tabler/icons-react";
import { formatBytes } from "@bonobo/ui";

export interface DownloadItem {
  id: string;
  modelId: string;
  filename: string;
  totalBytes: number;
  downloadedBytes: number;
  status: "pending" | "downloading" | "paused" | "complete" | "error";
  speedBps: number;
  error?: string;
}

interface Props {
  downloads: DownloadItem[];
  onCancel: (id: string) => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
}

function formatSpeed(bps: number): string {
  const mbps = bps / (1024 * 1024);
  return `${mbps.toFixed(1)} MB/s`;
}

export function HFDownloads({ downloads, onCancel, onPause, onResume }: Props) {
  if (downloads.length === 0) return null;

  return (
    <Paper p="sm" withBorder>
      <Text size="sm" fw={500} mb="xs">Downloads</Text>
      <Stack gap="xs">
        {downloads.map((dl) => (
          <div key={dl.id}>
            <Group justify="space-between" mb={4}>
              <Text size="xs" truncate style={{ maxWidth: 200 }}>
                {dl.filename}
              </Text>
              <Group gap="xs">
                {dl.status === "complete" && <Badge color="green" size="xs">Complete</Badge>}
                {dl.status === "error" && <Badge color="red" size="xs">Error</Badge>}
                {dl.status === "downloading" && (
                  <Text size="xs" c="dimmed">{formatSpeed(dl.speedBps)}</Text>
                )}
                {dl.status !== "complete" && (
                  <ActionIcon
                    size="xs"
                    variant="subtle"
                    onClick={() => {
                      if (dl.status === "downloading") onPause(dl.id);
                      else if (dl.status === "paused") onResume(dl.id);
                    }}
                  >
                    {dl.status === "downloading" ? <IconPlayerPause size={12} /> : <IconPlayerPlay size={12} />}
                  </ActionIcon>
                )}
                {dl.status !== "complete" && (
                  <ActionIcon size="xs" variant="subtle" color="red" onClick={() => onCancel(dl.id)}>
                    <IconX size={12} />
                  </ActionIcon>
                )}
              </Group>
            </Group>
            <Progress
              value={dl.totalBytes > 0 ? (dl.downloadedBytes / dl.totalBytes) * 100 : 0}
              size="sm"
              color={dl.status === "error" ? "red" : "blue"}
            />
            <Text size="xs" c="dimmed">
              {formatBytes(dl.downloadedBytes)} / {formatBytes(dl.totalBytes)}
            </Text>
          </div>
        ))}
      </Stack>
    </Paper>
  );
}
