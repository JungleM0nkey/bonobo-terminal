import { describe, it, expect, beforeEach } from "bun:test";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  __setDbPathForTest,
  upsertProvider,
  upsertModel,
  setModelEnabled,
} from "../../../services/stores/remoteModelsStore.js";
import { getEnabledRemotePresets } from "../../../services/remoteModels/presetBridge.js";
import type {
  RemoteProvider,
  RemoteModel,
  ProviderId,
} from "@bonobo/shared-schemas";

function providerFixture(overrides: Partial<RemoteProvider> = {}): RemoteProvider {
  return {
    providerId: "synthetic" as ProviderId,
    displayName: "Synthetic",
    baseUrl: "https://api.synthetic.new/openai/v1",
    catalogUrl: "https://api.synthetic.new/openai/v1/models",
    docsUrl: "https://docs.synthetic.new",
    apiKeyEnv: "SYNTHETIC_API_KEY",
    strategy: "openaiCompat",
    lastFetchedAt: null,
    lastFetchError: null,
    keySet: false,
    ...overrides,
  };
}

function modelFixture(overrides: Partial<RemoteModel> = {}): RemoteModel {
  return {
    providerId: "synthetic" as ProviderId,
    modelId: "Qwen/Qwen3-8B",
    displayLabel: "Qwen3 8B",
    description: "Test fixture.",
    capabilities: {
      contextLength: 32768,
      maxOutputTokens: 4096,
      supportsVision: false,
      supportsTools: true,
      supportsThinking: false,
      pricing: { inputPerMillion: 0.5, outputPerMillion: 1.5 },
      tier: "on-demand",
    },
    capabilitySource: "provider",
    deprecated: false,
    replacedBy: null,
    enabled: false,
    presetId: null,
    firstSeenAt: 1_700_000_000_000,
    lastSeenAt: 1_700_000_000_000,
    enabledAt: null,
    ...overrides,
  };
}

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "rmsbridge-"));
  __setDbPathForTest(join(dir, "test.db"));
});

describe("presetBridge — outgoing wire format", () => {
  it("re-attaches the hf: prefix on synthetic modelIds (provider requires it)", () => {
    upsertProvider(providerFixture());
    upsertModel(modelFixture({ providerId: "synthetic" as ProviderId, modelId: "Qwen/Qwen3-8B" }));
    setModelEnabled("synthetic" as ProviderId, "Qwen/Qwen3-8B", true, "qwen3-8b-syn", 1);

    const presets = getEnabledRemotePresets();
    expect(presets).toHaveLength(1);
    expect(presets[0].remoteModelId).toBe("hf:Qwen/Qwen3-8B");
  });

  it("leaves non-synthetic modelIds bare", () => {
    upsertProvider(
      providerFixture({
        providerId: "deepinfra" as ProviderId,
        displayName: "DeepInfra",
        baseUrl: "https://api.deepinfra.com/v1/openai",
        catalogUrl: "https://api.deepinfra.com/v1/models",
        apiKeyEnv: "DEEPINFRA_API_KEY",
      }),
    );
    upsertModel(
      modelFixture({
        providerId: "deepinfra" as ProviderId,
        modelId: "deepseek-ai/DeepSeek-V3",
      }),
    );
    setModelEnabled(
      "deepinfra" as ProviderId,
      "deepseek-ai/DeepSeek-V3",
      true,
      "deepseek-v3-di",
      1,
    );

    const presets = getEnabledRemotePresets();
    expect(presets).toHaveLength(1);
    expect(presets[0].remoteModelId).toBe("deepseek-ai/DeepSeek-V3");
  });
});
