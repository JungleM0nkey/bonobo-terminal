import { useState, useEffect, useCallback } from "react";
import { Select } from "@mantine/core";
import { useAppStore } from "../../stores/appStore";
import { apiFetch } from "../../services/api";

interface ModelInfo {
  id: string;
  object?: string;
}

interface PresetInfo {
  id: string;
  label: string;
  remote?: boolean;
  remoteModelId?: string;
}

export function ModelSelector() {
  const model = useAppStore((s) => s.model);
  const setModel = useAppStore((s) => s.setModel);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [activePresetRemoteId, setActivePresetRemoteId] = useState<string | null>(null);

  const fetchModels = useCallback(() => {
    setLoading(true);
    apiFetch("/api/models")
      .then((r) => r.json())
      .then((data) => {
        const list: ModelInfo[] = data?.data ?? [];
        setModels(list);
        const currentModel = useAppStore.getState().model;
        if (!currentModel && list.length > 0) {
          setModel(list[0].id);
        }
      })
      .catch(() => {
        // Backend not available — will retry when llama comes online
      })
      .finally(() => setLoading(false));
  }, [setModel]);

  // Check if active preset is remote and set its model ID
  const checkActivePreset = useCallback(() => {
    apiFetch("/api/llama/config")
      .then((r) => r.json())
      .then((configData) => {
        if (!configData.activePresetId) return;
        // Fetch presets to check if active is remote
        return apiFetch("/api/llama/presets")
          .then((r) => r.json())
          .then((presets: PresetInfo[]) => {
            const active = presets.find((p) => p.id === configData.activePresetId);
            if (active?.remote && active.remoteModelId) {
              setActivePresetRemoteId(active.remoteModelId);
              // Auto-set the model to the preset's remote model ID
              setModel(active.remoteModelId);
            } else {
              setActivePresetRemoteId(null);
            }
          });
      })
      .catch(() => {});
  }, [setModel]);

  // Fetch on mount
  useEffect(() => {
    fetchModels();
    checkActivePreset();
  }, [fetchModels, checkActivePreset]);

  // Re-fetch when ik_llama.cpp comes online or preset changes
  useEffect(() => {
    const handler = () => {
      fetchModels();
      checkActivePreset();
    };
    window.addEventListener("ta:llama-online", handler);
    window.addEventListener("ta:preset-changed", handler);
    return () => {
      window.removeEventListener("ta:llama-online", handler);
      window.removeEventListener("ta:preset-changed", handler);
    };
  }, [fetchModels, checkActivePreset]);

  // When a remote preset is active, show its model ID as the selected value
  // and disable the selector (model is determined by the preset)
  if (activePresetRemoteId) {
    return (
      <Select
        label="Model"
        description="Determined by selected remote preset"
        data={[{ value: activePresetRemoteId, label: activePresetRemoteId }]}
        value={activePresetRemoteId}
        disabled
        size="sm"
      />
    );
  }

  return (
    <Select
      label="Model"
      placeholder={loading ? "Loading models..." : "Select a model"}
      data={models.map((m) => ({ value: m.id, label: m.id }))}
      value={model || null}
      onChange={(v) => v && setModel(v)}
      disabled={loading}
      searchable
      size="sm"
    />
  );
}
