import type { ModelPreset } from "../../components/settings/models/modelPanelTypes.js";
import { useModelsStore } from "../../stores/modelsStore.js";

/**
 * Lightweight read of local + remote presets for surfaces that need the
 * preset list but don't want `useModelPanelState`'s heavyweight surface
 * (provider statuses, swap/auth-token plumbing, etc.).
 *
 * Backed by `modelsStore.localPresets` — bootstrapped once at app start by
 * `<AppLayout>` and refreshed on every `presetChangedSeq` bump. This hook
 * was previously a per-mount fetcher; the lift to the store removes the
 * duplicate request and the first-render-empty flash.
 *
 * `loading` is true only until the very first store load resolves; after
 * that, refetches keep `loaded` true so consumers don't flicker on swap
 * / auto-registration. `error` is unused (errors log to console at the
 * store layer); kept in the return shape for backward compat.
 */
export function useLocalPresets(): {
  presets: ModelPreset[];
  loading: boolean;
  error: string | null;
} {
  const presets = useModelsStore((s) => s.localPresets) as ModelPreset[];
  const loaded = useModelsStore((s) => s.localPresetsLoaded);
  return { presets, loading: !loaded, error: null };
}
