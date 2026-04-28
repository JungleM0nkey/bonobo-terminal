import { useEffect, useState } from "react";
import {
  ModelPresetListSchema,
  type ModelPresetEgress,
} from "@bonobo/shared-schemas";
import { fetchJsonValidated } from "../services/api";
import { useModelsStore } from "../stores/modelsStore.js";
import { useUIStore } from "../stores/uiStore.js";

/**
 * Resolve a HuggingFace repo id to the local preset that owns it.
 *
 * The detail window is keyed by `repoId`, but tuning is keyed by `presetId`.
 * This hook performs the join: file-on-disk → modelPath → preset, preferring
 * curated presets (`avatarAuthor` set) over auto-registered shadows when both
 * exist for the same path. Returns null when the repo isn't installed locally
 * or no preset references it — callers should hide tuning UI in that case.
 *
 * Mirrors `groupInstalledByPreset` so curated/auto duplicates resolve the same
 * way they do in the providers list. Refetches when `presetChangedSeq` bumps
 * (auto-registration / swap).
 */
export function usePresetForRepo(
  repoId: string | null,
): ModelPresetEgress | null {
  const installed = useModelsStore((s) => s.installed);
  const presetChangedSeq = useUIStore((s) => s.presetChangedSeq);
  const [presets, setPresets] = useState<ModelPresetEgress[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetchJsonValidated("/api/llama/presets", ModelPresetListSchema)
      .then((data) => {
        if (!cancelled && data) setPresets(data);
      })
      .catch((err) => {
        // Swallowing here would hide schema drift and network failures —
        // the caller's matchedPreset would just stay null forever, looking
        // identical to "not installed". Surface in devtools at minimum.
        console.error("[usePresetForRepo] /api/llama/presets failed:", err);
      });
    return () => {
      cancelled = true;
    };
  }, [presetChangedSeq]);

  if (!repoId) return null;

  const installedFile = installed.find((f) => f.repoId === repoId);
  if (!installedFile) return null;

  const candidates = presets.filter(
    (p) => !p.remote && p.modelPath === installedFile.modelPath,
  );
  if (candidates.length === 0) return null;
  return candidates.find((p) => p.avatarAuthor) ?? candidates[0];
}
