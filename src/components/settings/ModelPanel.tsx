import { useMemo } from "react";
import {
  Button,
  Loader,
  Tooltip,
} from "@bonobo/ui";
import { IconCopy, IconChevronDown } from "@tabler/icons-react";
import { useModelPanelState } from "../../hooks/useModelPanelState";
import type { ModelPreset } from "./modelPanelTypes";
import { InferenceTuning } from "./InferenceTuning";
import { SpeedTestModal } from "./SpeedTestModal";
import { ResourceBar } from "./ResourceBar.js";
import { CrashHistoryPanel } from "./CrashHistoryPanel.js";
import { ProviderGroup } from "./ProviderGroup.js";
import { LocalModelCard } from "../shared/LocalModelCard.js";
import { useDeleteModel } from "../shared/DeleteModelModal.js";
import { groupInstalledByPreset } from "../shared/localModelGroups.js";
import { useUIStore } from "../../stores/uiStore.js";
import { useModelsStore } from "../../stores/modelsStore.js";
import classes from "./ModelPanel.module.css";

/* ── ModelPanel ─────────────────────────────────────────────────── */

interface ModelPanelProps {
  mode: "local" | "remote";
}

export function ModelPanel({ mode }: ModelPanelProps) {
  const setActiveRightTab = useUIStore((s) => s.setActiveRightTab);
  const toggleSettings = useUIStore((s) => s.toggleSettings);
  const installed = useModelsStore((s) => s.installed);
  const openModelDetail = useModelsStore((s) => s.openModelDetail);
  const {
    presets,
    activePresetId,
    activePreset,
    swapping,
    swapError,
    localCollapsed,
    setLocalCollapsed,
    resources,
    config,
    tokenCopied,
    providerStatuses,
    collapsedProviders,
    setCollapsedProviders,
    providerUsage,
    speedModalOpen,
    setSpeedModalOpen,
    measuredSpeeds,
    syntheticStatus,
    crashHistory,
    fetchError,
    fetchState,
    llamaStatus,
    llamaError,
    isRunning,
    authToken,
    handleSwap,
    handleAction,
    actionLoading,
    handleCopyToken,
    handleSpeedMeasured,
  } = useModelPanelState();

  const { request: requestDelete, modal: deleteModal } = useDeleteModel();

  // Local-mode preset+file groups. Small lists, hot dependency — recompute
  // each render rather than threading through more memoization wiring.
  const localGroups = useMemo(
    () => groupInstalledByPreset(presets, installed),
    [presets, installed],
  );

  /* ── Render ────────────────────────────────────────────────── */

  if (presets.length === 0) {
    return (
      <div className={classes.root}>
        {fetchError ? (
          <div className={classes.fetchError}>
            <span>Failed to load models</span>
            <Button size="compact-xs" variant="subtle" onClick={fetchState}>Retry</Button>
          </div>
        ) : (
          <Loader size="xs" />
        )}
      </div>
    );
  }

  const remotePresets = presets.filter((p) => p.remote);

  // Group remote presets by provider
  const providerGroups: { provider: string; presets: ModelPreset[] }[] = [];
  const seen = new Set<string>();
  for (const p of remotePresets) {
    const prov = p.provider ?? "Unknown";
    if (!seen.has(prov)) {
      seen.add(prov);
      providerGroups.push({ provider: prov, presets: remotePresets.filter((r) => (r.provider ?? "Unknown") === prov) });
    }
  }

  return (
    <div className={classes.root}>
      {/* ── Local mode ── */}
      {mode === "local" && (() => {
        const effectiveActiveId = activePresetId;
        const activeGroup = effectiveActiveId
          ? localGroups.find((g) => g.preset.id === effectiveActiveId)
          : null;
        const inactiveGroups = activeGroup
          ? localGroups.filter((g) => g.preset.id !== effectiveActiveId)
          : localGroups;
        const showOthers = !localCollapsed || !activeGroup;

        const handleLocalSelect = (presetId: string) => {
          handleSwap(presetId);
          setLocalCollapsed(true);
        };

        return (
          <>
            <Button
              size="compact-sm"
              variant="subtle"
              fullWidth
              style={{ justifyContent: "flex-start", fontFamily: "var(--font-mono)", fontSize: 11 }}
              onClick={() => { setActiveRightTab("models"); toggleSettings(); }}
            >
              Browse &amp; Download Models
            </Button>

            <div className={classes.presetList}>
              <span className={classes.groupStatus} style={{ padding: "6px 10px 4px" }}>
                <span className={classes.statusPulse} data-status={llamaStatus} />
                {llamaStatus}
                {config && <span className={classes.statusTextMuted}>:{config.port}</span>}
                {activeGroup && inactiveGroups.length > 0 && (
                  <button
                    type="button"
                    className={classes.collapseToggle}
                    onClick={() => setLocalCollapsed((c) => !c)}
                  >
                    {showOthers ? "Hide" : `${inactiveGroups.length} more`}
                    <IconChevronDown size={10} className={classes.collapseChevron} data-open={showOthers || undefined} />
                  </button>
                )}
              </span>

              {/* Active preset — always visible at top */}
              {activeGroup && (
                <>
                  <LocalModelCard
                    preset={activeGroup.preset}
                    installedFiles={activeGroup.files}
                    surface="settings"
                    isActive
                    isLoading={swapping || llamaStatus === "starting" || llamaStatus === "stopping"}
                    measuredSpeed={measuredSpeeds[activeGroup.preset.id]}
                    onOpenDetail={openModelDetail}
                    onActivate={handleLocalSelect}
                    onDelete={(p, f) => requestDelete({ preset: p, files: f })}
                  />
                  {resources && (
                    <ResourceBar
                      resources={resources}
                      llamaStatus={llamaStatus}
                      actionLoading={actionLoading}
                      isRunning={isRunning}
                      onAction={handleAction}
                      onSpeedTest={() => setSpeedModalOpen(true)}
                    />
                  )}
                </>
              )}

              {/* Inactive presets — animated collapse/expand */}
              {inactiveGroups.length > 0 && (
                <div className={classes.inactiveGroup} data-open={showOthers || undefined}>
                  <div className={classes.inactiveGroupInner}>
                    {inactiveGroups.map(({ preset, files }) => (
                      <div key={preset.id}>
                        <LocalModelCard
                          preset={preset}
                          installedFiles={files}
                          surface="settings"
                          isActive={false}
                          isLoading={preset.id === activePresetId && (swapping || llamaStatus === "starting" || llamaStatus === "stopping")}
                          measuredSpeed={measuredSpeeds[preset.id]}
                          onOpenDetail={openModelDetail}
                          onActivate={handleLocalSelect}
                          onDelete={(p, f) => requestDelete({ preset: p, files: f })}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {swapError && (
              <div className={classes.errorText}>{swapError}</div>
            )}

            {llamaStatus === "error" && (
              <CrashHistoryPanel
                crashHistory={crashHistory}
                llamaError={llamaError}
              />
            )}

            {config?.authToken && !authToken && (
              <div className={classes.controls}>
                <Tooltip label={tokenCopied ? "Copied & applied!" : "Copy token and fill auth field"}>
                  <Button
                    style={{ fontFamily: "var(--font-mono)", fontSize: 10 }}
                    size="compact-xs"
                    variant="subtle"
                    leftSection={<IconCopy size={12} />}
                    onClick={handleCopyToken}
                    color={tokenCopied ? "green" : undefined}
                    fullWidth
                  >
                    {tokenCopied ? "Applied!" : "Auto-fill auth token"}
                  </Button>
                </Tooltip>
              </div>
            )}

            <InferenceTuning
              presetId={activePresetId}
              isRemote={false}
              isRunning={llamaStatus === "running"}
              onRestartNeeded={() => handleAction("restart")}
            />
          </>
        );
      })()}

      {/* ── Remote mode ── */}
      {mode === "remote" && (
        <>
          {providerGroups.map(({ provider, presets: groupPresets }) => (
            <ProviderGroup
              key={provider}
              provider={provider}
              presets={groupPresets}
              status={providerStatuses[provider]}
              usage={providerUsage[provider]}
              syntheticQuota={provider === "Synthetic" ? syntheticStatus?.quota ?? null : null}
              activePresetId={activePresetId}
              swapping={swapping}
              collapsed={collapsedProviders[provider] ?? false}
              onToggleCollapse={() => setCollapsedProviders((s) => ({ ...s, [provider]: !(s[provider] ?? false) }))}
              onSwap={handleSwap}
            />
          ))}
        </>
      )}
      {activePresetId && !activePreset?.remote && (
        <SpeedTestModal
          opened={speedModalOpen}
          onClose={() => setSpeedModalOpen(false)}
          presetId={activePresetId}
          presetLabel={activePreset?.label ?? activePresetId}
          presetAvatarAuthor={activePreset?.avatarAuthor ?? null}
          isRunning={llamaStatus === "running"}
          onRestartNeeded={() => handleAction("restart")}
          onSpeedMeasured={handleSpeedMeasured}
        />
      )}

      {deleteModal}
    </div>
  );
}
