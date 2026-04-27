import { useState, useEffect, useCallback } from "react";
import { Loader } from "@bonobo/ui";
import { IconCpu, IconCloud } from "@tabler/icons-react";
import { fetchJson } from "../../services/api.js";
import { useUIStore } from "../../stores/uiStore.js";
import type { ModelPreset } from "../settings/models/modelPanelTypes";
import { formatContext } from "../settings/models/modelPanelTypes";
import { ModelAvatar } from "../shared/ModelAvatar.js";
import classes from "./ModelPicker.module.css";

interface ModelPickerProps {
  onSelect: (presetId: string) => void;
}

export function ModelPicker({ onSelect }: ModelPickerProps) {
  const [tab, setTab] = useState<"local" | "remote">("local");
  const [presets, setPresets] = useState<ModelPreset[]>([]);
  const [swappingId, setSwappingId] = useState<string | null>(null);
  const llamaStatus = useUIStore((s) => s.llamaStatus);

  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      fetchJson<ModelPreset[]>("/api/llama/presets"),
      fetchJson<{ activePresetId?: string }>("/api/llama/config"),
    ]).then(([presetData, configData]) => {
      if (presetData) setPresets(presetData);
      if (configData?.activePresetId) setActiveId(configData.activePresetId);
    }).catch(() => {});
  }, []);

  const localPresets = presets.filter((p) => !p.remote);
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
