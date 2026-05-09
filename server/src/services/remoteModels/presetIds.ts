/**
 * Deterministic preset-ID minting for remote models.
 *
 * Mirrors `services/modelPortal/presets.ts:presetIdFor`. The same
 * `(providerId, modelId)` pair always produces the same preset ID, so
 * `preset-overrides.json` tunings survive disable→re-enable cycles and
 * cross-session continuity is preserved.
 */

import type { ProviderId } from "@bonobo/shared-schemas";

export function remotePresetIdFor(
  providerId: ProviderId,
  modelId: string,
): string {
  const slug = `${providerId}-${modelId}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `remote-${slug}`;
}
