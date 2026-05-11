import { useEffect } from "react";
import { apiFetch } from "../../services/api";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { useUIStore } from "../../stores/uiStore.js";
import { useModelsStore } from "../../stores/modelsStore.js";
import { useModelAvatarStore } from "../../stores/modelAvatarStore.js";

/**
 * On mount (and whenever the backend signals a preset change via SSE),
 * fetch the server's active preset config and reconcile the Zustand store
 * so StatusBar / ChatInput don't show stale values from localStorage.
 *
 * Presets themselves come from `modelsStore.localPresets` (loaded by
 * `<AppLayout>`) — this hook only owns the active-id config fetch and the
 * derived avatar/streaming-stats writes. Subscribing to `localPresets`
 * means the sync re-runs when the bootstrap fetch resolves, so the active
 * preset metadata lands as soon as both pieces are available.
 */
export function usePresetSync(authToken: string | null) {
  const setModel = useSettingsStore((s) => s.setModel);
  const setPresetIsRemote = useUIStore((s) => s.setPresetIsRemote);
  const setPresetSupportsVision = useUIStore((s) => s.setPresetSupportsVision);
  const setStreamingStats = useUIStore((s) => s.setStreamingStats);
  const setPresetSynced = useUIStore((s) => s.setPresetSynced);
  const setActivePresetMeta = useUIStore((s) => s.setActivePresetMeta);
  // Re-run sync whenever the SSE stream detects a backend preset change
  // OR the store's preset list refreshes (the active id may resolve to a
  // newly-registered preset that wasn't in the previous snapshot).
  const presetChangedSeq = useUIStore((s) => s.presetChangedSeq);
  const presets = useModelsStore((s) => s.localPresets);

  useEffect(() => {
    if (!authToken) return;

    (async () => {
      try {
        const configRes = await apiFetch("/api/llama/config");
        if (!configRes.ok) return;

        const config = await configRes.json();
        const activeId: string | null = config.activePresetId;
        if (!activeId) return;

        // Warm the avatar cache for every preset on screen so the
        // ModelPicker / Settings tabs render with first-paint avatars.
        const authors = presets
          .map((p) => p.avatarAuthor)
          .filter((a): a is string => !!a);
        if (authors.length > 0) useModelAvatarStore.getState().prefetch(authors);

        const active = presets.find((p) => p.id === activeId);
        if (active) {
          setPresetIsRemote(active.remote === true);
          setPresetSupportsVision(active.vision === true);
          const modelId = active.remote && active.remoteModelId ? active.remoteModelId : active.id;
          setModel(modelId, active.label);
          setActivePresetMeta({
            isRemote: active.remote === true,
            supportsVision: active.vision === true,
            provider: active.provider ?? null,
            pricing: active.pricing ?? null,
            contextSize: active.contextSize ?? null,
            avatarAuthor: active.avatarAuthor ?? null,
            modelPath: active.modelPath ?? null,
          });
          if (active.contextSize) {
            setStreamingStats({ contextMax: active.contextSize });
          }
          setPresetSynced(true);
          return;
        }

        // Fallback: no preset match — just set the ID
        setModel(activeId, activeId);
      } catch {
        // Server not available — keep persisted values
      }
    })();
  }, [authToken, presetChangedSeq, presets, setModel, setPresetIsRemote, setPresetSupportsVision, setStreamingStats, setPresetSynced, setActivePresetMeta]);
}
