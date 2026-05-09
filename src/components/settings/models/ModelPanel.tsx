import { createContext, useContext, useMemo, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  Button,
  Loader,
  Tooltip,
} from "@bonobo/ui";
import { IconCopy, IconChevronDown, IconGripVertical } from "@tabler/icons-react";
import { useModelPanelState } from "../../../hooks/useModelPanelState";
import type { ModelPreset } from "./modelPanelTypes";
import { SpeedTestModal } from "./SpeedTestModal";
import { ResourceBar } from "./ResourceBar.js";
import { LlamaErrorAlert } from "./LlamaErrorAlert.js";
import { ProviderGroup } from "./ProviderGroup.js";
import { LocalModelCard } from "../../shared/LocalModelCard.js";
import { useDeleteModel } from "../../shared/DeleteModelModal.js";
import { groupInstalledByPreset } from "../../shared/localModelGroups.js";
import { useModelsStore } from "../../../stores/modelsStore.js";
import { useSettingsStore } from "../../../stores/settingsStore.js";
import {
  useVerticalCardDrag,
  mergeOrder,
} from "../../shared/hooks/useVerticalCardDrag.js";
import classes from "./ModelPanel.module.css";

/* ── ModelPanel ─────────────────────────────────────────────────── */

interface ModelPanelProps {
  mode: "local" | "remote";
}

export function ModelPanel({ mode }: ModelPanelProps) {
  const installed = useModelsStore((s) => s.installed);
  const openModelDetail = useModelsStore((s) => s.openModelDetail);
  const localPresetOrder = useSettingsStore((s) => s.localPresetOrder);
  const setLocalPresetOrder = useSettingsStore((s) => s.setLocalPresetOrder);
  const remoteProviderOrder = useSettingsStore((s) => s.remoteProviderOrder);
  const setRemoteProviderOrder = useSettingsStore((s) => s.setRemoteProviderOrder);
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

  // Group remote presets by provider — preserve API insertion order; user
  // reorder is layered on via `remoteProviderOrder` below.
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
        // Hide inactive presets without files on disk — mirrors Models →
        // Installed and ensures a deleted preset disappears immediately. The
        // active preset stays even with no files so the user can still stop it.
        const inactiveBase = (activeGroup
          ? localGroups.filter((g) => g.preset.id !== effectiveActiveId)
          : localGroups
        ).filter((g) => g.files.length > 0);
        // Apply persisted reorder. New presets append at the bottom.
        const inactiveIds = inactiveBase.map((g) => g.preset.id);
        const orderedIds = mergeOrder(localPresetOrder, inactiveIds);
        const inactiveGroups = orderedIds
          .map((id) => inactiveBase.find((g) => g.preset.id === id))
          .filter((g): g is NonNullable<typeof g> => Boolean(g));
        const showOthers = !localCollapsed || !activeGroup;

        const handleLocalSelect = (presetId: string) => {
          handleSwap(presetId);
          setLocalCollapsed(true);
        };

        return (
          <>
            <div className={classes.presetList}>
              {/* Slim collapse toggle row — only renders when there's both an
                  active card and inactive cards to show/hide. The old
                  "stopped :8080" pulse moved to the profiles footer. */}
              {activeGroup && inactiveGroups.length > 0 && (
                <div className={classes.collapseRow}>
                  <button
                    type="button"
                    className={classes.collapseToggle}
                    onClick={() => setLocalCollapsed((c) => !c)}
                  >
                    {showOthers ? "Hide" : `${inactiveGroups.length} more`}
                    <IconChevronDown size={10} className={classes.collapseChevron} data-open={showOthers || undefined} />
                  </button>
                </div>
              )}

              {/* Active preset — always visible at top, with resource bar
                  attached as a footer row. The static gutter on the left
                  matches the inactive cards' drag column so all rows align
                  on the same grid; an accent bar in the gutter signals
                  "active model" without needing chrome elsewhere. */}
              {activeGroup && (
                <>
                  <StaticCardRow active={llamaStatus === "running"}>
                    <LocalModelCard
                      preset={activeGroup.preset}
                      installedFiles={activeGroup.files}
                      surface="settings"
                      isActive={llamaStatus === "running"}
                      isLoading={swapping || llamaStatus === "starting" || llamaStatus === "stopping"}
                      measuredSpeed={measuredSpeeds[activeGroup.preset.id]}
                      onOpenDetail={openModelDetail}
                      onActivate={handleLocalSelect}
                      suppressPlayButton={resources !== null}
                      onDelete={(p, f) => requestDelete({ preset: p, files: f })}
                    />
                  </StaticCardRow>
                  {resources && (
                    <StaticCardRow active={llamaStatus === "running"}>
                      <ResourceBar
                        resources={resources}
                        llamaStatus={llamaStatus}
                        actionLoading={actionLoading}
                        isRunning={isRunning}
                        onAction={handleAction}
                        onSpeedTest={() => setSpeedModalOpen(true)}
                      />
                    </StaticCardRow>
                  )}
                </>
              )}

              {/* Inactive presets — animated collapse/expand, drag-to-reorder. */}
              {inactiveGroups.length > 0 && (
                <div className={classes.inactiveGroup} data-open={showOthers || undefined}>
                  <DraggableCardList
                    ids={orderedIds}
                    onReorder={setLocalPresetOrder}
                    className={classes.inactiveGroupInner}
                  >
                    {inactiveGroups.map(({ preset, files }) => (
                      <DraggableCardRow key={preset.id} id={preset.id}>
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
                      </DraggableCardRow>
                    ))}
                  </DraggableCardList>
                </div>
              )}
            </div>

            {(swapError || llamaStatus === "error") && (
              <LlamaErrorAlert
                llamaError={swapError ?? llamaError}
                crashHistory={crashHistory}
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
          </>
        );
      })()}

      {/* ── Remote mode ── */}
      {mode === "remote" && (() => {
        const providerNames = providerGroups.map((g) => g.provider);
        const orderedProviders = mergeOrder(remoteProviderOrder, providerNames);
        const orderedGroups = orderedProviders
          .map((name) => providerGroups.find((g) => g.provider === name))
          .filter((g): g is NonNullable<typeof g> => Boolean(g));
        return (
          <DraggableCardList
            ids={orderedProviders}
            onReorder={setRemoteProviderOrder}
            className={classes.providerStack}
          >
            {orderedGroups.map(({ provider, presets: groupPresets }) => (
              <DraggableCardRow key={provider} id={provider}>
                <ProviderGroup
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
              </DraggableCardRow>
            ))}
          </DraggableCardList>
        );
      })()}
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

/* ── Drag-reorder primitives ─────────────────────────────────────
   Internal to ModelPanel — generic enough to back both the local
   inactive-cards stack and the remote provider sections. The grip handle
   reveals on hover and only the handle starts a drag, so card-body clicks
   (activate, open detail, expand provider) keep working unchanged.
   The shared hook lives in components/shared/hooks/useVerticalCardDrag.ts. */

interface DragContextValue {
  onHandlePointerDown: (e: ReactPointerEvent, id: string) => void;
  draggingId: string | null;
  dropTargetId: string | null;
  dropSide: "top" | "bottom" | null;
}

const DragContext = createContext<DragContextValue | null>(null);

interface DraggableCardListProps {
  ids: string[];
  onReorder: (ids: string[]) => void;
  className?: string;
  children: ReactNode;
}

function DraggableCardList({ ids, onReorder, className, children }: DraggableCardListProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const drag = useVerticalCardDrag({ ids, onReorder, containerRef });
  return (
    <div ref={containerRef} className={className}>
      <DragContext.Provider value={drag}>{children}</DragContext.Provider>
    </div>
  );
}

/** Non-draggable counterpart to `DraggableCardRow`. Renders the same
 *  two-column grid (gutter + content) so static rows align with draggable
 *  rows on the same vertical axis. The gutter optionally shows a small
 *  green accent rule to mark the active model — a quiet status indicator
 *  that lives where the grip handle would otherwise be. */
function StaticCardRow({ active = false, children }: { active?: boolean; children: ReactNode }) {
  return (
    <div className={classes.staticRow}>
      <span className={classes.staticGutter} data-active={active || undefined} aria-hidden="true" />
      {children}
    </div>
  );
}

function DraggableCardRow({ id, children }: { id: string; children: ReactNode }) {
  const ctx = useContext(DragContext);
  if (!ctx) return <>{children}</>;
  const isDragging = ctx.draggingId === id;
  const isDropTarget = ctx.dropTargetId === id;
  return (
    <div
      data-card-id={id}
      className={classes.dragRow}
      data-dragging={isDragging || undefined}
      data-drop-top={(isDropTarget && ctx.dropSide === "top") || undefined}
      data-drop-bottom={(isDropTarget && ctx.dropSide === "bottom") || undefined}
    >
      <button
        type="button"
        className={classes.dragHandle}
        aria-label="Drag to reorder"
        onPointerDown={(e) => ctx.onHandlePointerDown(e, id)}
        onClick={(e) => e.stopPropagation()}
      >
        <IconGripVertical size={12} />
      </button>
      {children}
    </div>
  );
}
