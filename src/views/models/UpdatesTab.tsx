import { Alert, Button, Code, Group, PresetCard, Scrollbar, Stack, Text, Tooltip, formatBytes, formatRelativeTime } from "@bonobo/ui";
import type { UpdateStatus } from "@bonobo/shared-schemas";
import { useModelsStore } from "../../stores/modelsStore.js";
import { SavePathStrip } from "./components/SavePathStrip.js";
import { AuthorAvatar } from "./components/AuthorAvatar.js";
import { useClickableCard } from "./hooks/useClickableCard.js";

export function UpdatesTab() {
  const updates = useModelsStore((s) => s.updates.filter((u) => u.hasUpdate));
  const lastCheck = useModelsStore((s) => s.lastUpdateCheckAt);
  const check = useModelsStore((s) => s.runUpdateCheck);
  const openDetail = useModelsStore((s) => s.openModelDetail);

  return (
    <Stack gap={0} style={{ flex: 1, minHeight: 0 }}>
      <SavePathStrip />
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

        <Scrollbar variant="thin" overflowX="hidden" style={{ flex: 1 }}>
          <Stack gap="xs">
            {updates.map((u) => (
              <UpdateCard key={`${u.repoId}/${u.filename}`} update={u} onOpen={() => openDetail(u.repoId)} />
            ))}
          </Stack>
        </Scrollbar>
      </Stack>
    </Stack>
  );
}

function UpdateCard({ update: u, onOpen }: { update: UpdateStatus; onOpen: () => void }) {
  const cardProps = useClickableCard(onOpen, `Open details for ${u.repoId}`);
  return (
    <div {...cardProps}>
      <PresetCard.Card variant="attention">
        <PresetCard.Header>
          <PresetCard.Title>
            <AuthorAvatar author={u.repoId.split("/")[0]} size={20} />
            <span style={{ marginLeft: 8 }}>{u.repoId}</span>
            <PresetCard.Badge color="yellow">UPDATE AVAILABLE</PresetCard.Badge>
          </PresetCard.Title>
          <PresetCard.Meta>
            {u.sizeDelta != null && (
              <PresetCard.MetaItem color={u.sizeDelta > 0 ? "accent" : "dimmed"}>
                {u.sizeDelta > 0 ? "+" : "−"}{formatBytes(Math.abs(u.sizeDelta))}
              </PresetCard.MetaItem>
            )}
          </PresetCard.Meta>
          <div onClick={(e) => e.stopPropagation()}>
            <Tooltip label="Coming in v2.1" position="top">
              <div style={{ display: "inline-flex" }}>
                <Button variant="subtle" size="xs" disabled>Update</Button>
              </div>
            </Tooltip>
          </div>
        </PresetCard.Header>
        <PresetCard.Description>
          {u.filename} · <Code>{u.currentBlobSha256.slice(0, 7)}</Code> → <Code>{u.latestBlobSha256.slice(0, 7)}</Code>
        </PresetCard.Description>
      </PresetCard.Card>
    </div>
  );
}
