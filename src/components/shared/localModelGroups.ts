import type { ModelPreset } from "@bonobo/ui";
import type { InstalledModel } from "@bonobo/shared-schemas";

export interface PresetWithFiles {
  preset: ModelPreset;
  files: InstalledModel[];
}

/**
 * Join `presets` (`/api/llama/presets`) with `installed` (`/api/models/installed`)
 * via `presetId`. Skips remote presets — this surface is local-only.
 *
 * For multi-file presets (e.g. split-GGUF Q4_K_XL bundles), all matching rows
 * land in the same `files` array; the card aggregates `sizeBytes`.
 */
export function groupInstalledByPreset(
  presets: ModelPreset[],
  installed: InstalledModel[],
): PresetWithFiles[] {
  const byPresetId = new Map<string, InstalledModel[]>();
  for (const f of installed) {
    if (!f.presetId) continue;
    const arr = byPresetId.get(f.presetId);
    if (arr) arr.push(f);
    else byPresetId.set(f.presetId, [f]);
  }
  return presets
    .filter((p) => !p.remote)
    .map((p) => ({ preset: p, files: byPresetId.get(p.id) ?? [] }));
}

/** Sum `sizeBytes` across the installed files for a single preset. */
export function totalBytes(files: InstalledModel[]): number {
  return files.reduce((acc, f) => acc + f.sizeBytes, 0);
}

/** First file's repoId, used as the "open detail" target. Split GGUFs share
 *  one repoId so picking files[0] is safe. Returns null when no files exist. */
export function primaryRepoId(files: InstalledModel[]): string | null {
  return files[0]?.repoId ?? null;
}
