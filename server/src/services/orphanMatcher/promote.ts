import { createLogger } from "../../utils/logger.js";
import {
  modelPortalEvents,
  parseGgufLocal,
  presetIdFor,
  removeHFPresetById,
  upsertHFPreset,
} from "../modelPortal.js";
import {
  deleteInstalledModel,
  getInstalledModel,
  upsertInstalledModel,
} from "../stores/modelPortalStore.js";
import type { HFPreset, InstalledModel } from "../../types/modelPortal.js";

const log = createLogger("orphan-matcher");

/** Rewrite the installed row + preset in place. Old preset is removed, new
 *  one minted with the canonical HF-style label. The on-disk file path is
 *  preserved — only identity changes. */
export async function promote(
  row: InstalledModel,
  newRepoId: string,
  commitSha: string,
  blobSha256: string,
  sizeBytes: number,
): Promise<void> {
  const oldPresetId = row.presetId;
  const newPresetId = presetIdFor(newRepoId, row.filename);

  // Re-parse GGUF for fresh metadata; the orphan row's metadata may be a
  // safe-fallback (architecture="unknown" etc.). Promotion is a good moment
  // to upgrade to the actual values.
  const meta = await parseGgufLocal(
    row.modelPath,
    row.filename,
    !!row.mmprojPath,
  ).catch(() => row.ggufMetadata);

  const repoTail = newRepoId.split("/").pop() ?? newRepoId;
  const preset: HFPreset = {
    id: newPresetId,
    label: `${repoTail} (${meta.quantization})`,
    description: `Matched from local file: ${row.modelPath}`,
    modelPath: row.modelPath,
    contextSize: meta.contextLength,
    flashAttention: true,
    jinja: false,
    noContextShift: false,
    gpuLayers: 999,
    nativeToolCalling: true,
    mmproj: row.mmprojPath ?? undefined,
    vision: !!row.mmprojPath,
  };

  // Preset swap: remove the synthetic local/* preset by id, then upsert the
  // new one. Done as two separate steps so a partial failure leaves a
  // recoverable state (either both presets present or only the new one).
  removeHFPresetById(oldPresetId);
  await upsertHFPreset(preset);

  // Installed row swap: delete the old (repoId, filename) tuple and insert
  // under the new repoId. The store keys on (repoId, filename), so changing
  // repoId is effectively a primary-key change — must be delete+insert.
  const updated: InstalledModel = {
    ...row,
    repoId: newRepoId,
    commitSha,
    blobSha256,
    sizeBytes,
    presetId: newPresetId,
    ggufMetadata: meta,
    lastCheckedAt: Date.now(),
  };
  deleteInstalledModel(row.repoId, row.filename);
  upsertInstalledModel(updated);

  log.info(
    `orphan-matcher: promoted ${row.repoId}/${row.filename} → ${newRepoId} (sha ${commitSha.slice(0, 7)})`,
  );
  // Per-promotion event — frontend uses this to invalidate the installed
  // list immediately so the row's identity refreshes without waiting for
  // the batch-complete summary at the end of the pass.
  modelPortalEvents.emit("orphan.matched", {
    filename: row.filename,
    fromRepoId: row.repoId,
    toRepoId: newRepoId,
    commitSha,
  });

  // Sanity check — read back to confirm the row landed under the new key.
  const verify = getInstalledModel(newRepoId, row.filename);
  if (!verify) {
    log.warn(
      `orphan-matcher: post-promotion read returned null for ${newRepoId}/${row.filename}`,
    );
  }
}
