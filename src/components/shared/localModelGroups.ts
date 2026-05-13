import type { ModelPreset } from "../settings/models/modelPanelTypes.js";
import type { InstalledModel } from "@bonobo/shared-schemas";

export interface PresetWithFiles {
  preset: ModelPreset;
  files: InstalledModel[];
}

/**
 * Join `presets` (`/api/llama/presets`) with `installed` (`/api/models/installed`)
 * and dedupe by on-disk `modelPath`. Skips remote presets — this surface is
 * local-only.
 *
 * The same GGUF can be referenced by two presets: a curated entry from
 * `model-presets.json` (has `avatarAuthor`, clean label) and an auto-registered
 * shadow created at download time (no avatar, repo-derived label). They share
 * the same `modelPath`. We collapse them to a single row keyed by `modelPath`,
 * preferring the preset with `avatarAuthor` set so the UI is consistent across
 * Settings → Local and Models → Installed.
 *
 * For multi-file presets (e.g. split-GGUF Q4_K_XL bundles), all rows that share
 * a `modelPath` land in the same `files` array; the card aggregates `sizeBytes`.
 */
export function groupInstalledByPreset(
  presets: ModelPreset[],
  installed: InstalledModel[],
): PresetWithFiles[] {
  const localPresets = presets.filter((p) => !p.remote);

  // Pick the preferred preset for each modelPath: curated (has avatarAuthor)
  // wins over auto-registered.
  const preferredByPath = new Map<string, ModelPreset>();
  for (const p of localPresets) {
    if (!p.modelPath) continue;
    const existing = preferredByPath.get(p.modelPath);
    if (!existing || (p.avatarAuthor && !existing.avatarAuthor)) {
      preferredByPath.set(p.modelPath, p);
    }
  }

  // Match files by modelPath rather than presetId — `installed_models.presetId`
  // may point to a preset we just deduped away.
  const filesByPath = new Map<string, InstalledModel[]>();
  for (const f of installed) {
    const arr = filesByPath.get(f.modelPath);
    if (arr) arr.push(f);
    else filesByPath.set(f.modelPath, [f]);
  }

  const seen = new Set<string>();
  const result: PresetWithFiles[] = [];
  for (const p of localPresets) {
    const preferred = p.modelPath ? preferredByPath.get(p.modelPath) ?? p : p;
    if (seen.has(preferred.id)) continue;
    seen.add(preferred.id);
    const files = preferred.modelPath ? filesByPath.get(preferred.modelPath) ?? [] : [];
    result.push({ preset: preferred, files });
  }
  return result;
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

/**
 * Resolve the local preset that owns a given on-disk modelPath, applying the
 * same curated-vs-auto preference rule used by `groupInstalledByPreset`:
 * curated entries (those with `avatarAuthor` set) win over auto-registered
 * shadows when both reference the same path.
 *
 * Generic over the preset shape so both `ModelPreset` (UI type from
 * @bonobo/ui) and `ModelPresetEgress` (wire type from shared schemas) can
 * call it without lossy casts. The structurally-shared fields are enough.
 */
export function findLocalPresetForPath<
  P extends { remote?: boolean; modelPath?: string; avatarAuthor?: string },
>(presets: P[], modelPath: string): P | null {
  const candidates = presets.filter(
    (p) => !p.remote && p.modelPath === modelPath,
  );
  if (candidates.length === 0) return null;
  return candidates.find((p) => p.avatarAuthor) ?? candidates[0];
}
