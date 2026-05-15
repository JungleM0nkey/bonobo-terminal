import { createContext, useContext, useEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  Button,
  Loader,
  Tooltip,
} from "@bonobo/ui";
import { IconCopy, IconChevronDown, IconGripVertical } from "@tabler/icons-react";
import { useModelPanelState } from "../../../hooks/models/useModelPanelState";
import type { ModelPreset } from "./modelPanelTypes";
import { SpeedTestModal } from "./SpeedTestModal";
import { ResourceBar } from "./ResourceBar.js";
import { LlamaErrorAlert } from "./LlamaErrorAlert.js";
import { RemoteProviderGroup } from "./RemoteProviderGroup.js";
import { LocalModelCard } from "../../shared/LocalModelCard.js";
import { ModelAvatar } from "../../shared/ModelAvatar.js";
import { DragGhostPill, DragGhostPortal, type DragGhostPointer } from "../../shared/DragGhost.js";
import { useDeleteModel } from "../../shared/DeleteModelModal.js";
import { groupInstalledByPreset } from "../../shared/localModelGroups.js";
import { useModelsStore } from "../../../stores/modelsStore.js";
import { useRemoteModelsStore } from "../../../stores/remoteModelsStore.js";
import { useSettingsStore } from "../../../stores/settingsStore.js";
import { useUIStore } from "../../../stores/uiStore.js";
import { RemotePresetRow } from "./RemotePresetRow.js";
import type { RemoteProvider } from "@bonobo/shared-schemas";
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
  const remoteModelOrder = useSettingsStore((s) => s.remoteModelOrder);
  const setRemoteModelOrder = useSettingsStore((s) => s.setRemoteModelOrder);
  // Lazy-load the remote provider catalog the first time the user opens the
  // Providers tab so `<ProviderAvatar>` can resolve a brand favicon for each
  // section header.
  const remoteProviders = useRemoteModelsStore((s) => s.providers);
  const loadRemoteProviders = useRemoteModelsStore((s) => s.loadProviders);
  const openModelsRemoteForProvider = useUIStore(
    (s) => s.openModelsRemoteForProvider,
  );
  useEffect(() => {
    if (mode === "remote" && remoteProviders.length === 0) {
      void loadRemoteProviders();
    }
  }, [mode, remoteProviders.length, loadRemoteProviders]);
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
  // Hidden presets (user-toggled "Visible in provider selection" → off in
  // ModelDetailWindow) are filtered out, but the currently-active preset
  // stays visible so the user can always swap off it.
  const localGroups = useMemo(
    () =>
      groupInstalledByPreset(presets, installed).filter(
        (g) => g.preset.hidden !== true || g.preset.id === activePresetId,
      ),
    [presets, installed, activePresetId],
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
              {/* Active preset — always visible at top, with resource bar
                  attached as a footer row. The static gutter on the left
                  matches the inactive cards' drag column so all rows align
                  on the same grid; an accent bar in the gutter signals
                  "active model" without needing chrome elsewhere. */}
              {activeGroup && (
                <>
                  <StaticCardRow status={llamaStatus}>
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
                    <StaticCardRow className={classes.resourceRow}>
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
                  {/* Slim collapse toggle row — sits below the active card +
                      ResourceBar, above the inactive-cards stack. Collapsed
                      state shows up to 4 stacked avatars of the hidden
                      presets as a visual hint of what's behind the count. */}
                  {inactiveGroups.length > 0 && (
                    <div
                      className={classes.collapseRow}
                      // Suppresses the drawer-level "N more" pill while THIS
                      // collapse-row is showing its own "{N} more" toggle —
                      // avoids two competing overflow indicators stacked on
                      // top of each other. The affordance picks this up via
                      // `container.querySelector("[data-pill-suppressor]")`.
                      data-pill-suppressor={!showOthers || undefined}
                    >
                      <button
                        type="button"
                        className={classes.collapseToggle}
                        onClick={() => setLocalCollapsed((c) => !c)}
                      >
                        {!showOthers && (
                          <span className={classes.avatarStack} aria-hidden="true">
                            {inactiveGroups.slice(0, 4).map(({ preset }) => (
                              <ModelAvatar
                                key={preset.id}
                                preset={preset}
                                size={14}
                                className={classes.avatarStackItem}
                              />
                            ))}
                          </span>
                        )}
                        {showOthers ? "Hide" : `${inactiveGroups.length} more`}
                        <IconChevronDown size={10} className={classes.collapseChevron} data-open={showOthers || undefined} />
                      </button>
                    </div>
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
                    data-running={llamaStatus === "running" || undefined}
                  >
                    {inactiveGroups.map(({ preset, files }) => (
                      <DraggableCardRow
                        key={preset.id}
                        id={preset.id}
                        ghostLabel={preset.label}
                        ghostIcon={<ModelAvatar preset={preset} size={14} />}
                      >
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
      {mode === "remote" && (
        <div className={classes.providerStack}>
          {providerGroups.map(({ provider, presets: groupPresets }) => {
            const status = providerStatuses[provider];
            const isConnected = status?.connected === true;
            const collapsed = collapsedProviders[provider] ?? false;
            // Per-provider model order — persisted in settingsStore as a
            // provider→ids map. Backend insertion order wins for any preset
            // the user hasn't touched.
            const groupIds = groupPresets.map((p) => p.id);
            const persisted = remoteModelOrder[provider] ?? [];
            const orderedIds = mergeOrder(persisted, groupIds);
            const orderedPresets = orderedIds
              .map((id) => groupPresets.find((p) => p.id === id))
              .filter((p): p is NonNullable<typeof p> => Boolean(p));
            const remoteProvider =
              remoteProviders.find(
                (rp) => rp.displayName.toLowerCase() === provider.toLowerCase(),
              ) ?? null;
            const hasActiveModel = orderedPresets.some(
              (p) => p.id === activePresetId,
            );
            return (
              <RemoteProviderGroup
                key={provider}
                provider={provider}
                remoteProvider={remoteProvider}
                status={status}
                hasActiveModel={hasActiveModel}
                usage={providerUsage[provider]}
                syntheticQuota={
                  provider === "Synthetic" ? syntheticStatus?.quota ?? null : null
                }
                collapsed={collapsed}
                onToggleCollapse={() =>
                  setCollapsedProviders((s) => ({
                    ...s,
                    [provider]: !(s[provider] ?? false),
                  }))
                }
                onConfigure={
                  remoteProvider
                    ? () => openModelsRemoteForProvider(remoteProvider.providerId)
                    : undefined
                }
              >
                <DraggableCardList
                  ids={orderedIds}
                  onReorder={(ids) => setRemoteModelOrder(provider, ids)}
                  className={classes.remoteCardList}
                >
                  {orderedPresets.map((p) => {
                    const isActive = p.id === activePresetId;
                    const isDisabled = swapping || (!isConnected && !isActive);
                    const isLoading = isActive && swapping;
                    // `RemoteCatalogRow` needs a RemoteProvider for its
                    // brand-favicon avatar. When the catalog hasn't loaded
                    // yet, fall back to a minimal synthetic provider so the
                    // row can still render with a neutral cloud glyph.
                    const rowProvider: RemoteProvider = remoteProvider ?? {
                      providerId: provider.toLowerCase() as RemoteProvider["providerId"],
                      displayName: provider,
                      baseUrl: "https://example.invalid",
                      catalogUrl: null,
                      docsUrl: null,
                      apiKeyEnv: "",
                      strategy: "openaiCompat",
                      lastFetchedAt: null,
                      lastFetchError: null,
                      keySet: status?.connected === true,
                    };
                    return (
                      <div key={p.id} className={classes.treeRow}>
                        <DraggableCardRow
                          id={p.id}
                          ghostLabel={p.label}
                          ghostIcon={<ModelAvatar preset={p} size={14} />}
                        >
                          <RemotePresetRow
                            preset={p}
                            provider={rowProvider}
                            isActive={isActive}
                            isLoading={isLoading}
                            disabled={isDisabled}
                            onSelect={handleSwap}
                          />
                        </DraggableCardRow>
                      </div>
                    );
                  })}
                </DraggableCardList>
              </RemoteProviderGroup>
            );
          })}
        </div>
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
  pointer: DragGhostPointer | null;
}

const DragContext = createContext<DragContextValue | null>(null);

interface DraggableCardListProps {
  ids: string[];
  onReorder: (ids: string[]) => void;
  className?: string;
  children: ReactNode;
  /** Forwarded to the wrapper div so callers can drive CSS state (e.g.
   *  `data-running` on the local inactive stack to gate the fade-back). */
  "data-running"?: true | undefined;
}

function DraggableCardList({ ids, onReorder, className, children, ...rest }: DraggableCardListProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const drag = useVerticalCardDrag({ ids, onReorder, containerRef });
  return (
    <div ref={containerRef} className={className} {...rest}>
      <DragContext.Provider value={drag}>{children}</DragContext.Provider>
    </div>
  );
}

/** Non-draggable counterpart to `DraggableCardRow`. Renders the same
 *  two-column grid (gutter + content) so static rows align with draggable
 *  rows on the same vertical axis.
 *
 *  When `status` is set, the gutter renders a status pill (grey / green /
 *  yellow / red, with a vertical flowing-energy animation for live states)
 *  via the `data-status` attribute. Rows without `status` (e.g. the
 *  ResourceBar footer row) get a blank gutter. */
function StaticCardRow({
  status,
  className,
  children,
}: {
  /** Mirrors `llamaStatus` in `useUIStore` — keep in sync if either is
   *  extended. Narrow union ensures the CSS attribute selectors stay the
   *  source of truth for which states paint the pill. */
  status?: "stopped" | "starting" | "running" | "stopping" | "error";
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className ? `${classes.staticRow} ${className}` : classes.staticRow}>
      <span className={classes.staticGutter} data-status={status} aria-hidden="true" />
      {children}
    </div>
  );
}

function DraggableCardRow({
  id,
  ghostLabel,
  ghostIcon,
  children,
}: {
  id: string;
  /** Label rendered in the floating drag-ghost pill while this row is held.
   *  Usually the preset's display name. */
  ghostLabel: string;
  /** Optional leading icon for the drag-ghost (typically a `<ModelAvatar>`). */
  ghostIcon?: ReactNode;
  children: ReactNode;
}) {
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
      {isDragging && ctx.pointer ? (
        <DragGhostPortal pointer={ctx.pointer}>
          <DragGhostPill label={ghostLabel} icon={ghostIcon} />
        </DragGhostPortal>
      ) : null}
    </div>
  );
}
