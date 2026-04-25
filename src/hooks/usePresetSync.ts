import { useEffect } from "react";
import { apiFetch, fetchJsonValidated } from "../services/api";
import { ModelPresetListSchema } from "@bonobo/shared-schemas";
import { useSettingsStore } from "../stores/settingsStore.js";
import { useUIStore } from "../stores/uiStore.js";
import { useModelAvatarStore } from "../stores/modelAvatarStore.js";

/**
 * On mount (and whenever the backend signals a preset change via SSE),
 * fetch the server's active preset config and reconcile the Zustand store
 * so StatusBar / ChatInput don't show stale values from localStorage.
 */
export function usePresetSync(authToken: string | null) {
  const setModel = useSettingsStore((s) => s.setModel);
  const setPresetIsRemote = useUIStore((s) => s.setPresetIsRemote);
  const setPresetSupportsVision = useUIStore((s) => s.setPresetSupportsVision);
  const setStreamingStats = useUIStore((s) => s.setStreamingStats);
  const setPresetSynced = useUIStore((s) => s.setPresetSynced);
  const setActivePresetMeta = useUIStore((s) => s.setActivePresetMeta);
  // Re-run sync whenever the SSE stream detects a backend preset change
  const presetChangedSeq = useUIStore((s) => s.presetChangedSeq);

  useEffect(() => {
    if (!authToken) return;

    (async () => {
      try {
        const [configRes, presets] = await Promise.all([
          apiFetch("/api/llama/config"),
          fetchJsonValidated("/api/llama/presets", ModelPresetListSchema),
        ]);
        if (!configRes.ok) return;

        const config = await configRes.json();
        const activeId: string | null = config.activePresetId;
        if (!activeId) return;

        // Find the matching preset to get label + remote flag
        if (presets) {

          // Warm the avatar cache for every preset on screen so the
          // ModelPicker / Settings tabs render with first-paint avatars.
          const authors = presets.map((p) => p.avatarAuthor).filter((a): a is string => !!a);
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
        }

        // Fallback: no preset match — just set the ID
        setModel(activeId, activeId);
      } catch {
        // Server not available — keep persisted values
      }
    })();
  }, [authToken, presetChangedSeq, setModel, setPresetIsRemote, setPresetSupportsVision, setStreamingStats, setPresetSynced, setActivePresetMeta]);
}
