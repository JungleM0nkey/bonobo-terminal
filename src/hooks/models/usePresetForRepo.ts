import type { ModelPresetEgress } from "@bonobo/shared-schemas";
import { useModelsStore } from "../../stores/modelsStore.js";
import { findLocalPresetForPath } from "../../components/shared/localModelGroups.js";

/**
 * Resolve a HuggingFace repo id to the local preset that owns it.
 *
 * The detail window is keyed by `repoId`, but tuning is keyed by `presetId`.
 * This hook performs the join: file-on-disk → modelPath → preset, preferring
 * curated presets over auto-registered shadows via `findLocalPresetForPath`.
 * Returns null when the repo isn't installed locally or no preset references
 * it — callers should hide tuning UI in that case.
 *
 * Reads from `modelsStore.localPresets` synchronously (bootstrapped once at
 * app start in AppLayout). No own fetch, no first-render flash.
 */
export function usePresetForRepo(
  repoId: string | null,
): ModelPresetEgress | null {
  const installed = useModelsStore((s) => s.installed);
  const presets = useModelsStore((s) => s.localPresets);

  if (!repoId) return null;

  const installedFile = installed.find((f) => f.repoId === repoId);
  if (!installedFile) return null;

  return findLocalPresetForPath(presets, installedFile.modelPath);
}
