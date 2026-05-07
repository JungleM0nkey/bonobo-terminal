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
};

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
    remoteModelId: rm.modelId,
    provider: PROVIDER_DISPLAY_NAMES[rm.providerId] ?? rm.providerId,
    vision: rm.capabilities.supportsVision,
    ...(author ? { avatarAuthor: author } : {}),
  };

  if (rm.capabilities.maxOutputTokens !== null) {
    preset.maxTokens = rm.capabilities.maxOutputTokens;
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

  return preset;
}

export function getEnabledRemotePresets(): ModelPreset[] {
  return listEnabledModels()
    .map(remoteModelToPreset)
    .filter((p): p is ModelPreset => p !== null);
}
