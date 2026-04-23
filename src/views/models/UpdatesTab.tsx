import { Alert, Button, Code, Group, ScrollArea, Stack, Text, formatBytes, formatRelativeTime } from "@bonobo/ui";
import { useModelsStore } from "../../stores/modelsStore.js";

export function UpdatesTab() {
  const updates = useModelsStore((s) => s.updates.filter((u) => u.hasUpdate));
  const lastCheck = useModelsStore((s) => s.lastUpdateCheckAt);
  const check = useModelsStore((s) => s.runUpdateCheck);

  return (
    <Stack gap="xs" p="sm" style={{ flex: 1, minHeight: 0 }}>
      <Group justify="space-between">
        <Text size="xs" c="dimmed">
          {lastCheck ? `Last checked ${formatRelativeTime(lastCheck)}` : "Never checked"}
        </Text>
        <Button variant="subtle" size="xs" onClick={() => void check(true)}>Check now</Button>
      </Group>

      {updates.length === 0 && (
        <Alert color="blue" variant="light">All installed models are up to date.</Alert>
      )}

      <ScrollArea style={{ flex: 1 }}>
        <Stack gap="xs">
          {updates.map((u) => (
            <Group
              key={`${u.repoId}/${u.filename}`}
              justify="space-between"
              wrap="nowrap"
              style={{
                padding: "8px 12px",
                border: "1px solid var(--bonobo-color-yellow-5)",
                borderRadius: "var(--bonobo-radius-sm)",
              }}
            >
              <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
                <Text size="sm" fw={500} truncate>{u.repoId} · {u.filename}</Text>
                <Text size="xs" c="dimmed">
                  <Code>{u.currentBlobSha256.slice(0, 7)}</Code>
                  {" → "}
                  <Code>{u.latestBlobSha256.slice(0, 7)}</Code>
                  {u.sizeDelta != null && ` · ${u.sizeDelta > 0 ? "+" : ""}${formatBytes(Math.abs(u.sizeDelta))}`}
                </Text>
              </Stack>
              <Button variant="subtle" size="xs" disabled>Update (coming in v2.1)</Button>
            </Group>
          ))}
        </Stack>
      </ScrollArea>
    </Stack>
  );
}
