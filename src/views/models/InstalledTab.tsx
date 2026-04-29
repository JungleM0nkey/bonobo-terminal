import { useEffect, useMemo } from "react";
import {
  ActionIcon,
  Loader,
  Scrollbar,
  Stack,
  Text,
  Tooltip,
  notify,
} from "@bonobo/ui";
import { SavePathStrip } from "./components/SavePathStrip.js";
import { InstallProgressCard } from "./components/InstallProgressCard.js";
import { IconRefresh } from "@tabler/icons-react";
import { useModelsStore } from "../../stores/modelsStore.js";
import { useLocalPresets } from "../../hooks/useLocalPresets.js";
import { useActiveInstallRuns } from "../../hooks/useActiveInstallRuns.js";
import { LocalModelCard } from "../../components/shared/LocalModelCard.js";
import { useDeleteModel } from "../../components/shared/DeleteModelModal.js";
import { PanelLoading } from "../../components/shared/PanelLoading.js";
import { groupInstalledByPreset } from "../../components/shared/localModelGroups.js";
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
  const loadInstalled = useModelsStore((s) => s.loadInstalled);
  const scanning = useModelsStore((s) => s.scanning);
  const rescan = useModelsStore((s) => s.rescan);
  const openDetail = useModelsStore((s) => s.openModelDetail);

  const { presets, loading: presetsLoading } = useLocalPresets();
  const { request: requestDelete, modal: deleteModal } = useDeleteModel();
  const { active: activeRuns } = useActiveInstallRuns();

  // Auto-refresh on mount — the watcher may have mutated installed_models
  // while the tab wasn't focused. No silent scan call; the watcher already
  // reconciled. This is just a read.
  useEffect(() => {
    void loadInstalled();
  }, [loadInstalled]);

  // Group installed files by preset; only render presets that actually have
  // files on disk (a preset registered without any files is an empty shell).
  const groups = useMemo(
    () => groupInstalledByPreset(presets, installed).filter((g) => g.files.length > 0),
    [presets, installed],
  );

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

  const isLoading = loading || presetsLoading;
  const hasAnyData = groups.length > 0;

  return (
    <div className={styles.tab}>
      <SavePathStrip
        rightSlot={
          <Tooltip label={scanning ? "Rescanning..." : "Rescan models directory"} position="top">
            <ActionIcon
              variant="subtle"
              size="sm"
              aria-label="Rescan models directory"
              onClick={() => void handleRescan()}
              disabled={scanning}
            >
              {scanning ? <Loader size="xs" /> : <IconRefresh size={14} />}
            </ActionIcon>
          </Tooltip>
        }
      />

      <Scrollbar variant="thin" overflowX="hidden" className={styles.scrollArea}>
        {activeRuns.length > 0 && (
          <Stack gap="xs" p="sm">
            {activeRuns.map((r) => (
              <InstallProgressCard key={r.id} runId={r.id} />
            ))}
          </Stack>
        )}
        {isLoading && !hasAnyData ? (
          <PanelLoading variant="list" rows={6} rowHeight={64} />
        ) : !hasAnyData ? (
          <div className={styles.installedEmpty}>
            <Text c="dimmed">No models installed yet. Head to Browse to install one.</Text>
          </div>
        ) : (
          <Stack gap="xs" p="sm">
            {groups.map(({ preset, files }) => (
              <LocalModelCard
                key={preset.id}
                preset={preset}
                installedFiles={files}
                surface="models"
                onOpenDetail={openDetail}
                onDelete={(p, f) => requestDelete({ preset: p, files: f })}
              />
            ))}
          </Stack>
        )}
      </Scrollbar>

      {deleteModal}
    </div>
  );
}
