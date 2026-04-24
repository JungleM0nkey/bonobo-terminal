import { useEffect, useState } from "react";
import {
  ActionIcon,
  Alert,
  Button,
  Loader,
  Menu,
  Modal,
  PresetCard,
  Scrollbar,
  Stack,
  Text,
  formatBytes,
  notify,
} from "@bonobo/ui";
import { SavePathStrip } from "./components/SavePathStrip.js";
import { AuthorAvatar } from "./components/AuthorAvatar.js";
import {
  IconDotsVertical,
  IconRefresh,
  IconTrash,
} from "@tabler/icons-react";
import type { InstalledModel } from "@bonobo/shared-schemas";
import { useModelsStore } from "../../stores/modelsStore.js";
import styles from "./InstalledTab.module.css";

/** Build the scan-complete toast from a reconcile result. Returns null when
 *  nothing changed so the caller can show a different "no-op" message. */
function describeScan(last: {
  adopted: number;
  autoRegistered: number;
  prunedPresets: number;
  residual: number;
}): string | null {
  const parts: string[] = [];
  if (last.autoRegistered > 0) parts.push(`registered ${last.autoRegistered}`);
  if (last.adopted > 0) parts.push(`adopted ${last.adopted}`);
  if (last.prunedPresets > 0) parts.push(`pruned ${last.prunedPresets}`);
  if (parts.length === 0) return null;
  return parts.join(", ");
}

export function InstalledTab() {
  const installed = useModelsStore((s) => s.installed);
  const loading = useModelsStore((s) => s.installedLoading);
  const remove = useModelsStore((s) => s.removeInstalled);
  const loadInstalled = useModelsStore((s) => s.loadInstalled);
  const scanning = useModelsStore((s) => s.scanning);
  const rescan = useModelsStore((s) => s.rescan);

  const [pendingDelete, setPendingDelete] = useState<InstalledModel | null>(null);

  // Auto-refresh on mount — the watcher may have mutated installed_models
  // while the tab wasn't focused. No silent scan call; the watcher already
  // reconciled. This is just a read.
  useEffect(() => {
    void loadInstalled();
  }, [loadInstalled]);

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

  async function handleRescan() {
    await rescan();
    const last = useModelsStore.getState().lastScan;
    if (!last) return;
    const summary = describeScan(last);
    if (summary) {
      notify({ title: "Rescan complete", message: summary, color: "green" });
    } else if (last.residual > 0) {
      notify({
        title: "Rescan complete",
        message: `${last.residual} file${last.residual === 1 ? "" : "s"} couldn't be auto-registered — check server logs.`,
        color: "yellow",
      });
    } else {
      notify({ title: "Rescan complete", message: "Everything up to date.", color: "blue" });
    }
  }

  return (
    <div className={styles.tab}>
      <SavePathStrip />
      <div className={styles.toolbar}>
        <Text size="sm" c="dimmed">
          {installed.length} installed model{installed.length === 1 ? "" : "s"}
        </Text>
        <Button
          variant="outline"
          size="xs"
          onClick={() => void handleRescan()}
          disabled={scanning}
          leftSection={
            scanning ? <Loader size="xs" /> : <IconRefresh size={14} />
          }
        >
          {scanning ? "Rescanning..." : "Rescan models directory"}
        </Button>
      </div>

      <Scrollbar variant="thin" className={styles.scrollArea}>
        {loading ? (
          <div style={{ padding: "var(--space-3)" }}>
            <Text c="dimmed">Loading...</Text>
          </div>
        ) : installed.length === 0 ? (
          <div className={styles.installedEmpty}>
            <Text c="dimmed">No models installed yet. Head to Browse to install one.</Text>
          </div>
        ) : (
          <Stack gap="xs" p="sm">
            {installed.map((m) => (
              <PresetCard.Card key={`${m.repoId}/${m.filename}`}>
                <PresetCard.Header>
                  <PresetCard.Title>
                    <AuthorAvatar author={m.repoId.split("/")[0]} size={20} />
                    <span style={{ marginLeft: 8 }}>{m.repoId}</span>
                    <PresetCard.Badge color="blue">INSTALLED</PresetCard.Badge>
                    {m.ggufMetadata.hasVision && <PresetCard.Badge color="teal">VISION</PresetCard.Badge>}
                  </PresetCard.Title>
                  <PresetCard.Meta>
                    <PresetCard.MetaItem>{formatBytes(m.sizeBytes)}</PresetCard.MetaItem>
                    <PresetCard.MetaItem>ctx {m.ggufMetadata.contextLength}</PresetCard.MetaItem>
                  </PresetCard.Meta>
                  <Menu>
                    <Menu.Target>
                      <ActionIcon variant="subtle" size="sm" aria-label={`Actions for ${m.repoId}`}>
                        <IconDotsVertical size={14} />
                      </ActionIcon>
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
                </PresetCard.Header>
                <PresetCard.Description>
                  {m.filename} · {m.ggufMetadata.architecture} · {m.ggufMetadata.quantization}
                </PresetCard.Description>
              </PresetCard.Card>
            ))}
          </Stack>
        )}
      </Scrollbar>

      <Modal
        opened={!!pendingDelete}
        onClose={() => setPendingDelete(null)}
        title="Delete model?"
        size="sm"
      >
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
    </div>
  );
}
