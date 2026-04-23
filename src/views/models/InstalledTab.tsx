import { useState } from "react";
import {
  Alert, Button, Group, Menu, Modal, ScrollArea, Stack, Text, formatBytes, notify,
} from "@bonobo/ui";
import { IconDotsVertical, IconTrash } from "@tabler/icons-react";
import type { InstalledModel } from "../../types/modelPortal.js";
import { useModelsStore } from "../../stores/modelsStore.js";

export function InstalledTab() {
  const installed = useModelsStore((s) => s.installed);
  const loading = useModelsStore((s) => s.installedLoading);
  const remove = useModelsStore((s) => s.removeInstalled);

  const [pendingDelete, setPendingDelete] = useState<InstalledModel | null>(null);

  async function confirmDelete() {
    if (!pendingDelete) return;
    try {
      await remove(pendingDelete.repoId, pendingDelete.filename);
      notify({ title: "Model deleted", message: pendingDelete.filename, color: "green" });
    } catch (err) {
      notify({ title: "Delete failed", message: String(err), color: "red" });
    } finally {
      setPendingDelete(null);
    }
  }

  if (loading) return <Text c="dimmed">Loading...</Text>;
  if (installed.length === 0) {
    return (
      <Stack align="center" justify="center" style={{ flex: 1, padding: "32px 16px" }}>
        <Text c="dimmed">No models installed yet. Head to Browse to install one.</Text>
      </Stack>
    );
  }

  return (
    <>
      <ScrollArea style={{ flex: 1 }}>
        <Stack gap="xs" p="sm">
          {installed.map((m) => (
            <Group
              key={`${m.repoId}/${m.filename}`}
              justify="space-between"
              wrap="nowrap"
              style={{
                padding: "8px 12px",
                border: "1px solid var(--bonobo-color-border)",
                borderRadius: "var(--bonobo-radius-sm)",
              }}
            >
              <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
                <Text size="sm" fw={500} truncate>
                  {m.repoId}
                  <Text span c="dimmed"> · {m.filename}</Text>
                </Text>
                <Text size="xs" c="dimmed">
                  {m.ggufMetadata.architecture} · {m.ggufMetadata.quantization} ·
                  {" "}ctx {m.ggufMetadata.contextLength} · {formatBytes(m.sizeBytes)}
                  {m.ggufMetadata.hasVision && " · vision"}
                </Text>
              </Stack>
              <Menu>
                <Menu.Target>
                  <div style={{ display: "inline-flex" }}>
                    <Button variant="subtle" size="xs" style={{ padding: "4px" }}>
                      <IconDotsVertical size={14} />
                    </Button>
                  </div>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Item
                    leftIcon={<IconTrash size={14} />}
                    onSelect={() => setPendingDelete(m)}
                    color="red"
                  >
                    Delete
                  </Menu.Item>
                </Menu.Dropdown>
              </Menu>
            </Group>
          ))}
        </Stack>
      </ScrollArea>

      <Modal opened={!!pendingDelete} onClose={() => setPendingDelete(null)} title="Delete model?" size="sm">
        <Alert color="yellow" variant="light">
          This will delete the GGUF file from disk and remove its preset. The download is not recoverable.
        </Alert>
        <Text size="sm" style={{ marginTop: 8 }}>
          {pendingDelete?.repoId} · {pendingDelete?.filename}
        </Text>
        <Modal.Footer>
          <Button variant="subtle" onClick={() => setPendingDelete(null)}>Cancel</Button>
          <Button color="danger" onClick={() => void confirmDelete()}>Delete</Button>
        </Modal.Footer>
      </Modal>
    </>
  );
}
