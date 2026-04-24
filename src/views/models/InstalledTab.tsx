import { useState } from "react";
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
  Tooltip,
  formatBytes,
  notify,
} from "@bonobo/ui";
import { SavePathStrip } from "./components/SavePathStrip.js";
import {
  IconCopy,
  IconDotsVertical,
  IconPlus,
  IconRefresh,
  IconTrash,
} from "@tabler/icons-react";
import type { InstalledModel } from "@bonobo/shared-schemas";
import { useModelsStore } from "../../stores/modelsStore.js";
import styles from "./InstalledTab.module.css";

/**
 * Split an absolute path into `{ basename, dirname }`. Uses `/` as the
 * separator since the backend runs on POSIX. No `path` module in the
 * browser.
 */
function splitPath(absPath: string): { basename: string; dirname: string } {
  const lastSlash = absPath.lastIndexOf("/");
  if (lastSlash < 0) return { basename: absPath, dirname: "" };
  return {
    basename: absPath.slice(lastSlash + 1),
    dirname: absPath.slice(0, lastSlash),
  };
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function InstalledTab() {
  const installed = useModelsStore((s) => s.installed);
  const loading = useModelsStore((s) => s.installedLoading);
  const remove = useModelsStore((s) => s.removeInstalled);

  const orphans = useModelsStore((s) => s.orphans);
  const scanningOrphans = useModelsStore((s) => s.scanningOrphans);
  const lastScanAdopted = useModelsStore((s) => s.lastScanAdopted);
  const scanOrphans = useModelsStore((s) => s.scanOrphans);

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

  async function handleScan() {
    await scanOrphans();
    const state = useModelsStore.getState();
    const adopted = state.lastScanAdopted ?? 0;
    const foundOrphans = state.orphans.length;
    if (adopted > 0 || foundOrphans > 0) {
      notify({
        title: "Scan complete",
        message: `Adopted ${adopted} file${adopted === 1 ? "" : "s"}, found ${foundOrphans} orphan${foundOrphans === 1 ? "" : "s"}.`,
        color: adopted > 0 ? "green" : "blue",
      });
    } else {
      notify({
        title: "Scan complete",
        message: "No orphans — all files accounted for.",
        color: "green",
      });
    }
  }

  async function handleCopyPath(path: string) {
    const ok = await copyToClipboard(path);
    if (ok) {
      notify({
        title: "Path copied",
        message: "Delete manually or wait for future integration.",
        color: "blue",
      });
    } else {
      notify({
        title: "Copy failed",
        message: "Clipboard is unavailable in this context.",
        color: "red",
      });
    }
  }

  const hasScanned = lastScanAdopted !== null;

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
          onClick={() => void handleScan()}
          disabled={scanningOrphans}
          leftSection={
            scanningOrphans ? <Loader size="xs" /> : <IconRefresh size={14} />
          }
        >
          {scanningOrphans ? "Scanning..." : "Scan disk for unindexed GGUFs"}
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
                    {m.repoId}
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

        {hasScanned && lastScanAdopted !== null && lastScanAdopted > 0 && (
          <div style={{ padding: "0 var(--space-3)", marginTop: "var(--space-3)" }}>
            <Alert color="blue" variant="light">
              Adopted {lastScanAdopted} file{lastScanAdopted === 1 ? "" : "s"} during scan.
            </Alert>
          </div>
        )}

        {hasScanned && orphans.length === 0 && (
          <>
            <div className={styles.sectionHeading}>Orphaned files (0)</div>
            <div className={styles.sectionSubtitle}>
              No orphans — all files accounted for.
            </div>
          </>
        )}

        {orphans.length > 0 && (
          <>
            <div className={styles.sectionHeading}>
              Orphaned files ({orphans.length})
            </div>
            <div className={styles.sectionSubtitle}>
              GGUF files on disk with no matching installed-models entry.
            </div>
            <Stack gap="xs" p="sm" style={{ paddingTop: 0 }}>
              {orphans.map((orphanPath) => {
                const { basename, dirname } = splitPath(orphanPath);
                return (
                  <div key={orphanPath} className={styles.orphanRow}>
                    <div className={styles.orphanMeta}>
                      <Text size="sm" fw={500} truncate>
                        {basename}
                      </Text>
                      <div className={styles.orphanPath} title={orphanPath}>
                        {dirname || orphanPath}
                      </div>
                    </div>
                    <div className={styles.orphanActions}>
                      <Tooltip label="Coming in a future session" position="top">
                        <div style={{ display: "inline-flex" }}>
                          <Button
                            variant="subtle"
                            size="xs"
                            disabled
                            leftSection={<IconPlus size={14} />}
                          >
                            Register as preset
                          </Button>
                        </div>
                      </Tooltip>
                      <Tooltip label="Copy absolute path to clipboard" position="top">
                        <ActionIcon
                          variant="subtle"
                          size="sm"
                          aria-label={`Copy path of ${basename}`}
                          onClick={() => void handleCopyPath(orphanPath)}
                        >
                          <IconCopy size={14} />
                        </ActionIcon>
                      </Tooltip>
                    </div>
                  </div>
                );
              })}
            </Stack>
          </>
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
