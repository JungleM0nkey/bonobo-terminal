import { useState, useEffect, useCallback, useMemo } from "react";
import { Loader } from "@bonobo/ui";
import { IconCpu, IconCloud, IconAlertTriangle } from "@tabler/icons-react";
import { fetchJson } from "../../../services/api.js";
import { useUIStore } from "../../../stores/uiStore.js";
import { useModelsStore } from "../../../stores/modelsStore.js";
import { useRemoteModelsStore } from "../../../stores/remoteModelsStore.js";
import type { ModelPreset } from "../../settings/models/modelPanelTypes";
import { formatContext } from "../../settings/models/modelPanelTypes";
import { ModelAvatar } from "../../shared/ModelAvatar.js";
import classes from "./ModelPicker.module.css";

interface ModelPickerProps {
  onSelect: (presetId: string) => void;
}

export function ModelPicker({ onSelect }: ModelPickerProps) {
  const [tab, setTab] = useState<"local" | "remote">("local");
  const [swappingId, setSwappingId] = useState<string | null>(null);
  const llamaStatus = useUIStore((s) => s.llamaStatus);
  // Re-fetch when something mutates the preset list (download completes,
  // installed model deleted, swap, etc.) so stale entries don't linger.
  const presetChangedSeq = useUIStore((s) => s.presetChangedSeq);

  // Presets are owned by `modelsStore` and refreshed centrally on
  // `presetChangedSeq` bumps — read synchronously instead of fetching here.
  const presets = useModelsStore((s) => s.localPresets) as ModelPreset[];

  // Enabled remote models — used to look up deprecation state for remote
  // presets. SSE in `useRemoteModelsStore` keeps this fresh; we just need to
  // seed the initial fetch on mount.
  const enabledRemoteModels = useRemoteModelsStore((s) => s.enabled);
  const loadEnabledRemote = useRemoteModelsStore((s) => s.loadEnabled);

  const [activeId, setActiveId] = useState<string | null>(null);

  // Active preset id is panel-local (the picker shows the running model
  // distinctly). The store's bootstrap doesn't track it, so this hook still
  // owns the lightweight config fetch.
  useEffect(() => {
    let cancelled = false;
    fetchJson<{ activePresetId?: string }>("/api/llama/config")
      .then((configData) => {
        if (cancelled) return;
        if (configData?.activePresetId) setActiveId(configData.activePresetId);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [presetChangedSeq]);

  useEffect(() => {
    void loadEnabledRemote();
  }, [loadEnabledRemote, presetChangedSeq]);

  // Index enabled remote models by presetId for O(1) lookup during render.
  const deprecatedPresetIds = useMemo(() => {
    const set = new Set<string>();
    for (const m of enabledRemoteModels) {
      if (m.deprecated && m.presetId) set.add(m.presetId);
    }
    return set;
  }, [enabledRemoteModels]);

  const localPresets = presets.filter((p) => !p.remote && p.hidden !== true);
  const remotePresets = presets.filter((p) => p.remote);

  // Group remote presets by provider
  const providerGroups: { provider: string; presets: ModelPreset[] }[] = [];
  if (tab === "remote") {
    const seen = new Set<string>();
    for (const p of remotePresets) {
      const prov = p.provider ?? "Unknown";
      if (!seen.has(prov)) {
        seen.add(prov);
        providerGroups.push({ provider: prov, presets: remotePresets.filter((r) => (r.provider ?? "Unknown") === prov) });
      }
    }
  }

  const handleSelect = useCallback((id: string) => {
    setSwappingId(id);
    onSelect(id);
  }, [onSelect]);

  const isRunningOrStarting = llamaStatus === "running" || llamaStatus === "starting";

  const renderItem = (p: ModelPreset) => {
    const isActive = p.id === activeId && isRunningOrStarting;
    const isLoading = p.id === swappingId;
    const ctx = formatContext(p.contextSize);
    const ScopeIcon = p.remote ? IconCloud : IconCpu;
    const displayLabel = p.remote ? p.label : `local/${p.label}`;
    const isDeprecated = p.remote === true && deprecatedPresetIds.has(p.id);
    // Phase E2 (2026-05-13): show a quality badge when the preset is flagged.
    const flags = (p.qualityFlags ?? []) as string[];
    const hasQualityFlag = flags.length > 0;
    const qualityLabel = flags.includes("weak-tool-use")
      ? "Tool-use flaky"
      : flags.includes("loops-on-reads")
      ? "Read-loops"
      : flags[0];
    const qualityTitle = flags.includes("weak-tool-use")
      ? "Tool-use flaky on this model. Pick Kimi K2 or DeepSeek V3 for code edits."
      : `Quality flags: ${flags.join(", ")}`;
    return (
      <button
        key={p.id}
        type="button"
        className={classes.pickerItem}
        data-active={isActive || undefined}
        data-loading={isLoading || undefined}
        disabled={!!swappingId}
        onClick={() => handleSelect(p.id)}
      >
        {isLoading ? (
          <Loader size={8} color="var(--bonobo-color-dimmed)" />
        ) : (
          <ModelAvatar preset={p} size={20} />
        )}
        <span className={classes.pickerItemInfo}>
          <span className={classes.pickerItemName}>
            <ScopeIcon size={10} className={classes.pickerItemScopeIcon} />
            <span className={classes.pickerItemNameText}>{displayLabel}</span>
            {isDeprecated && (
              <span
                className={classes.deprecatedChip}
                title="This model has been marked deprecated upstream."
              >
                <IconAlertTriangle size={9} stroke={2} aria-hidden />
                Deprecated
              </span>
            )}
            {hasQualityFlag && !isDeprecated && (
              <span className={classes.qualityChip} title={qualityTitle}>
                <IconAlertTriangle size={9} stroke={2} aria-hidden />
                {qualityLabel}
              </span>
            )}
          </span>
          {(p.briefDescription || ctx) && (
            <span className={classes.pickerItemMeta}>
              {ctx && <>{ctx}</>}
              {ctx && p.briefDescription && " \u00b7 "}
              {p.briefDescription}
            </span>
          )}
        </span>
      </button>
    );
  };

  return (
    <div className={classes.pickerBody}>
      <div className={classes.pickerTabs}>
        <button
          type="button"
          className={classes.pickerTab}
          data-active={tab === "local" || undefined}
          onClick={() => setTab("local")}
        >
          <IconCpu size={11} /> Local
        </button>
        <button
          type="button"
          className={classes.pickerTab}
          data-active={tab === "remote" || undefined}
          onClick={() => setTab("remote")}
        >
          <IconCloud size={11} /> Remote
        </button>
      </div>

      <div className={`${classes.pickerList} bonobo-scrollbar-thin`}>
        {tab === "local" ? (
          localPresets.length === 0 ? (
            <div className={classes.pickerEmpty}>No local models configured</div>
          ) : (
            localPresets.map(renderItem)
          )
        ) : (
          providerGroups.length === 0 ? (
            <div className={classes.pickerEmpty}>No remote providers configured</div>
          ) : (
            providerGroups.map(({ provider, presets: groupPresets }) => (
              <div key={provider}>
                <div className={classes.pickerProviderLabel}>{provider}</div>
                {groupPresets.map(renderItem)}
              </div>
            ))
          )
        )}
      </div>

    </div>
  );
}
