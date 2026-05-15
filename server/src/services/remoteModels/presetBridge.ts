/**
 * Bridge — convert an enabled `RemoteModel` into a `ModelPreset` so the
 * rest of the chat resolution path (orchestrationPrep → resolveRemoteConfig
 * → llmService) sees no difference between curated remote presets (the
 * old static JSON entries) and dynamically-enabled remote presets (this
 * file).
 *
 * The conversion is the seam that lets `findPreset(id)` keep working
 * unchanged. `getAllPresetsIncludingHF()` calls `getEnabledRemotePresets()`
 * once per call — cheap because the SQLite query is a partial-index hit.
 */

import { getProvider, listEnabledModels } from "../stores/remoteModelsStore.js";
import type { ModelPreset } from "../../config/modelPresets.js";
import type { RemoteModel } from "@bonobo/shared-schemas";

const PROVIDER_DISPLAY_NAMES: Record<string, string> = {
  synthetic: "Synthetic",
  deepinfra: "DeepInfra",
  minimax: "MiniMax",
  anthropic: "Anthropic",
};

/** Phase E1/E2 (2026-05-13): per-model quality overrides. Keyed by the bare
 *  `Owner/Repo` model id stored in SQLite. Models listed here get
 *  `forceXmlTools: true` (so native grammar-constrained sampling doesn't
 *  amplify their malformed-args drift) plus a `qualityFlags` badge so the
 *  user can see why we picked the slower XML path.
 *
 *  Match is **case-insensitive substring** — covers Owner/Repo prefix
 *  variations (e.g. `Qwen/Qwen3-Coder-480B-A35B-Instruct` and provider
 *  re-hosted siblings). */
const KNOWN_BAD_TOOL_USERS: Array<{ match: string; flags: string[] }> = [
  { match: "qwen3-coder-480b", flags: ["weak-tool-use", "loops-on-reads"] },
  { match: "qwen3.6-35b-a3b", flags: ["weak-tool-use"] },
  { match: "qwen3-6-35b-a3b", flags: ["weak-tool-use"] },
];

function lookupQualityFlags(modelId: string): string[] | null {
  const lower = modelId.toLowerCase();
  for (const { match, flags } of KNOWN_BAD_TOOL_USERS) {
    if (lower.includes(match)) return flags;
  }
  return null;
}

/**
 * Outgoing wire format for the `model` field in chat completion requests.
 * Storage stays canonical (bare `Owner/Repo`); we re-prefix here at emit
 * time so a future provider representation flip won't churn SQLite keys.
 *
 * - synthetic: requires `hf:Owner/Repo` (HF-hosted; provider rejects bare
 *   ids since the May 2026 validation tightening — error reads
 *   `Your model name should start with an hf: prefix`).
 * - deepinfra / minimax: accept bare ids; no prefix.
 */
function toWireModelId(providerId: string, bareModelId: string): string {
  if (providerId === "synthetic") {
    return bareModelId.startsWith("hf:") ? bareModelId : `hf:${bareModelId}`;
  }
  return bareModelId;
}

function remoteModelToPreset(rm: RemoteModel): ModelPreset | null {
  if (!rm.presetId) return null;
  const provider = getProvider(rm.providerId);
  if (!provider) return null;

  const slashIdx = rm.modelId.indexOf("/");
  const author = slashIdx > 0 ? rm.modelId.slice(0, slashIdx) : undefined;

  const preset: ModelPreset = {
    id: rm.presetId,
    label: rm.displayLabel,
    description: rm.description ?? "",
    modelPath: "",
    contextSize: rm.capabilities.contextLength ?? 0,
    flashAttention: false,
    jinja: false,
    noContextShift: false,
    nativeToolCalling: rm.capabilities.supportsTools,
    remote: true,
    baseUrl: provider.baseUrl,
    apiKeyEnv: provider.apiKeyEnv,
    remoteModelId: toWireModelId(rm.providerId, rm.modelId),
    provider: PROVIDER_DISPLAY_NAMES[rm.providerId] ?? rm.providerId,
    vision: rm.capabilities.supportsVision,
    ...(author ? { avatarAuthor: author } : {}),
  };

  if (rm.capabilities.maxOutputTokens !== null) {
    preset.maxTokens = rm.capabilities.maxOutputTokens;
  }

  // Seed a default thinking budget for Anthropic models that advertise
  // `supportsThinking`. The adapter requires `>= 1024` to engage extended
  // thinking; without this default, `runRoundLoop` passes
  // `preset?.thinkingBudget = undefined` and thinking never activates,
  // even for Opus 4.7 / Sonnet 4.6. Users can override per-preset via
  // `preset-overrides.json`. 8k is well below typical maxOutputTokens
  // (16k–32k) and far above the 1k minimum.
  if (rm.providerId === "anthropic" && rm.capabilities.supportsThinking) {
    preset.thinkingBudget = 8000;
  }

  if (rm.capabilities.pricing !== null) {
    const p = rm.capabilities.pricing;
    if (p.inputPerMillion !== null && p.outputPerMillion !== null) {
      preset.pricing = {
        inputPerMillion: p.inputPerMillion,
        outputPerMillion: p.outputPerMillion,
      };
    }
  }

  // Phase E1/E2 (2026-05-13): inject XML-tool override + quality badge for
  // known-bad-on-native models.
  const flags = lookupQualityFlags(rm.modelId);
  if (flags) {
    preset.forceXmlTools = true;
    preset.qualityFlags = flags;
  }

  return preset;
}

export function getEnabledRemotePresets(): ModelPreset[] {
  return listEnabledModels()
    .map(remoteModelToPreset)
    .filter((p): p is ModelPreset => p !== null);
}
