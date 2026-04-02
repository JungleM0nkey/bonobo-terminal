import { useEffect } from "react";
import { apiFetch } from "../services/api";
import { useSettingsStore } from "../stores/settingsStore.js";
import { useUIStore } from "../stores/uiStore.js";

/**
 * On mount, fetch the server's active preset config and reconcile the
 * Zustand store so StatusBar / ChatInput don't show stale values from
 * localStorage before ModelPanel mounts.
 */
export function usePresetSync(authToken: string | null) {
  const setModel = useSettingsStore((s) => s.setModel);
  const setPresetIsRemote = useUIStore((s) => s.setPresetIsRemote);
  const setPresetSupportsVision = useUIStore((s) => s.setPresetSupportsVision);
  const setStreamingStats = useUIStore((s) => s.setStreamingStats);
  const setPresetSynced = useUIStore((s) => s.setPresetSynced);

  useEffect(() => {
    if (!authToken) return;

    (async () => {
      try {
        const [configRes, presetsRes] = await Promise.all([
          apiFetch("/api/llama/config"),
          apiFetch("/api/llama/presets"),
        ]);
        if (!configRes.ok) return;

        const config = await configRes.json();
        const activeId: string | null = config.activePresetId;
        if (!activeId) return;

        // Find the matching preset to get label + remote flag
        if (presetsRes.ok) {
          const presets: { id: string; label: string; remote?: boolean; vision?: boolean; remoteModelId?: string; contextSize?: number }[] =
            await presetsRes.json();
          const active = presets.find((p) => p.id === activeId);
          if (active) {
            setPresetIsRemote(active.remote === true);
            setPresetSupportsVision(active.vision === true);
            const modelId = active.remote && active.remoteModelId ? active.remoteModelId : active.id;
            setModel(modelId, active.label);
            if (active.contextSize) {
              setStreamingStats({ contextMax: active.contextSize });
            }
            setPresetSynced(true);
            return;
          }
        }

        // Fallback: no preset match — just set the ID
        setModel(activeId, activeId);
      } catch {
        // Server not available — keep persisted values
      }
    })();
  }, [authToken, setModel, setPresetIsRemote, setPresetSupportsVision, setStreamingStats, setPresetSynced]);
}
