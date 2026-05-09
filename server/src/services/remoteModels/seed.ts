/**
 * One-shot startup seed — backfills `remote_providers` + carries the
 * curated `synthetic|deepinfra|minimax` arrays from `model-presets.json`
 * into `remote_models` rows with `enabled=1`.
 *
 * Idempotent: if the table already has rows for this provider, the seed
 * is a no-op. Existing user state (active preset, key bindings, override
 * tunings) is preserved because the curated preset IDs are reused as
 * `preset_id` values.
 *
 * Run order at boot:
 *   1. ensureProvidersSeeded()  — inserts provider rows
 *   2. seedCuratedRemoteModels() — copies curated presets if not already present
 *
 * After Phase 6 cleanup the `synthetic|deepinfra|minimax` arrays are
 * deleted from `model-presets.json` and this seed becomes a no-op.
 */

import { ALL_PRESETS } from "../../config/modelPresets.js";
import {
  getModel,
  upsertModel,
  listModelsByProvider,
} from "../stores/remoteModelsStore.js";
import { ensureProvidersSeeded } from "./catalog.js";
import { remotePresetIdFor } from "./presetIds.js";
import { mergeCapabilities } from "./normalize.js";
import { createLogger } from "../../utils/logger.js";
import type {
  ProviderId,
  RemoteModel,
  RemoteModelCapabilities,
} from "@bonobo/shared-schemas";

const log = createLogger("remoteModels:seed");

// Map curated `provider` field on ModelPreset → canonical providerId
const PROVIDER_NAME_MAP: Record<string, ProviderId> = {
  Synthetic: "synthetic",
  DeepInfra: "deepinfra",
  MiniMax: "minimax",
};

/**
 * Strip the strategy-specific prefixes off a `remoteModelId`.
 * Synthetic uses `hf:Owner/Repo`; everything else is bare.
 */
function normalizeRemoteModelId(remoteModelId: string): string {
  return remoteModelId.replace(/^hf:/i, "");
}

export function seedCuratedRemoteModels(): void {
  ensureProvidersSeeded();

  const now = Date.now();
  let totalSeeded = 0;
  const byProvider = new Map<ProviderId, number>();

  for (const preset of ALL_PRESETS) {
    if (!preset.remote) continue;
    if (!preset.provider) continue;
    if (!preset.remoteModelId) continue;

    const providerId = PROVIDER_NAME_MAP[preset.provider];
    if (!providerId) continue;

    const modelId = normalizeRemoteModelId(preset.remoteModelId);

    // Skip if already migrated — preserves user state across reboots.
    if (getModel(providerId, modelId)) continue;

    // Pull capabilities from the curated preset; merge with overrides /
    // fallback so the SQLite row is consistent with what live refreshes
    // would produce.
    const fromCurated: Partial<RemoteModelCapabilities> = {
      contextLength: preset.contextSize > 0 ? preset.contextSize : null,
      maxOutputTokens: preset.maxTokens ?? null,
      supportsVision: preset.vision ?? false,
      supportsTools: preset.nativeToolCalling ?? true,
      supportsThinking: false,
      pricing: preset.pricing
        ? {
            inputPerMillion: preset.pricing.inputPerMillion,
            outputPerMillion: preset.pricing.outputPerMillion,
          }
        : null,
      tier: null,
    };
    const merged = mergeCapabilities(providerId, modelId, fromCurated);

    const row: RemoteModel = {
      providerId,
      modelId,
      displayLabel: preset.label,
      description: preset.description ?? null,
      capabilities: merged.capabilities,
      // Curated entries are user-blessed: mark them as static-override
      // unless the merger upgraded them to provider data.
      capabilitySource: merged.source === "provider" ? "provider" : "static-override",
      deprecated: false,
      replacedBy: null,
      enabled: true,
      // Reuse the curated preset's id so `_activePreset` continuity is
      // preserved across the migration.
      presetId: preset.id ?? remotePresetIdFor(providerId, modelId),
      firstSeenAt: now,
      lastSeenAt: now,
      enabledAt: now,
    };
    upsertModel(row);
    totalSeeded++;
    byProvider.set(providerId, (byProvider.get(providerId) ?? 0) + 1);
  }

  if (totalSeeded > 0) {
    const breakdown = Array.from(byProvider.entries())
      .map(([id, n]) => `${id}=${n}`)
      .join(" ");
    log.info(`Seeded ${totalSeeded} curated remote models (${breakdown})`);
  } else {
    // Either already seeded, or curated arrays already removed (Phase 6).
    const totals = Object.values(PROVIDER_NAME_MAP).map((p) => ({
      providerId: p,
      count: listModelsByProvider(p).length,
    }));
    log.info(
      `Seed step: nothing to copy (existing rows: ${totals.map((t) => `${t.providerId}=${t.count}`).join(" ")})`,
    );
  }
}
