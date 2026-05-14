/**
 * Tests for ConfigProfiles.applyProfile() — the profile restore mechanism.
 *
 * These tests mock the side-effectful dependencies (apiKeyStore, presetOverrides,
 * proxyConfig, videoModels, legacyAgentBindings) so we can verify applyProfile()
 * calls them correctly without actually writing to disk for those subsystems.
 */
import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";
import { join } from "node:path";
import { existsSync, unlinkSync } from "node:fs";
import { SERVER_DATA_DIR } from "../../config/paths.js";

// ---------------------------------------------------------------------------
// Mocks — must be declared before mock.module calls and before importing
// the module under test.
// ---------------------------------------------------------------------------

const mockSaveAll = mock((_keys: Record<string, string>) => {});
const mockSetOverridesFor = mock((_id: string, _overrides: Record<string, unknown>) => {});
const mockSetActivePresetId = mock((_id: string) => {});
const mockSetProxyUrl = mock((_url: string | null) => {});
const mockSetActiveVideoModel = mock((_modelId: string) => {});
const mockSaveLegacyAgentModelOverride = mock((_agentId: string, _model: string) => {});

mock.module("../../services/apiKeyStore.js", () => ({
  saveAll: mockSaveAll,
  saveApiKey: mock(() => {}),
  loadSavedApiKeys: mock(() => {}),
  getProviderConfig: mock(() => null),
  PROVIDERS: {},
}));

mock.module("../../config/presetOverrides.js", () => ({
  setOverridesFor: mockSetOverridesFor,
  setActivePresetId: mockSetActivePresetId,
  getOverridesFor: mock(() => ({})),
  loadOverrides: mock(() => ({})),
  saveOverrides: mock(() => {}),
  resolvePreset: mock((id: string) => ({
    id,
    modelPath: "/test/model.gguf",
    remote: false,
    nativeToolCalling: false,
  })),
  getActivePresetId: mock(() => null),
  invalidateCache: mock(() => {}),
}));

mock.module("../../config/proxyConfig.js", () => ({
  setProxyUrl: mockSetProxyUrl,
  getProxyUrl: mock(() => null),
  getProxyConfig: mock(() => ({ proxyUrl: null, regions: [] })),
}));

mock.module("../../config/videoModels.js", () => ({
  setActiveVideoModel: mockSetActiveVideoModel,
  getActiveVideoModel: mock(() => ({ id: "test-video", label: "Test Video" })),
  getActiveVideoModelId: mock(() => "test-video"),
  VIDEO_MODELS: [{ id: "test-video", label: "Test Video" }],
}));

mock.module("../../services/agents/legacyAgentBindings.js", () => ({
  saveLegacyAgentModelOverride: mockSaveLegacyAgentModelOverride,
  LEGACY_AGENT_ID_TO_CAPABILITY: { research: "research" },
}));

// ---------------------------------------------------------------------------
// Import module under test AFTER mocks are registered
// ---------------------------------------------------------------------------

import { ConfigProfiles } from "../../config/configProfiles.js";

// ---------------------------------------------------------------------------
// Test setup
// ---------------------------------------------------------------------------

const PROFILES_PATH = join(SERVER_DATA_DIR, "config-profiles.json");

function cleanup(): void {
  ConfigProfiles.invalidateCache();
  if (existsSync(PROFILES_PATH)) {
    unlinkSync(PROFILES_PATH);
  }
  try { if (existsSync(`${PROFILES_PATH}.bak`)) unlinkSync(`${PROFILES_PATH}.bak`); } catch { /* ignore */ }
  try { if (existsSync(`${PROFILES_PATH}.tmp`)) unlinkSync(`${PROFILES_PATH}.tmp`); } catch { /* ignore */ }
}

beforeEach(() => {
  cleanup();
  mockSaveAll.mockReset();
  mockSetOverridesFor.mockReset();
  mockSetActivePresetId.mockReset();
  mockSetProxyUrl.mockReset();
  mockSetActiveVideoModel.mockReset();
  mockSaveLegacyAgentModelOverride.mockReset();
});

afterEach(() => {
  cleanup();
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("ConfigProfiles.applyProfile", () => {
  it("returns ApplyResult with frontend settings and no errors on success", () => {
    ConfigProfiles.createProfile("test-profile", {
      name: "Test",
      frontend: { terminalTheme: "dark", terminalFontSize: 14 },
    });

    const result = ConfigProfiles.applyProfile("test-profile");

    expect(result.errors).toHaveLength(0);
    expect(result.frontend).toEqual({ terminalTheme: "dark", terminalFontSize: 14 });
  });

  it("calls saveAll with apiKeys from the profile", () => {
    ConfigProfiles.createProfile("test-profile", {
      name: "Test",
      apiKeys: { SYNTHETIC_API_KEY: "sk-test-123" },
    });

    ConfigProfiles.applyProfile("test-profile");

    expect(mockSaveAll).toHaveBeenCalledWith({ SYNTHETIC_API_KEY: "sk-test-123" });
  });

  it("does not call saveAll when profile has no apiKeys", () => {
    ConfigProfiles.createProfile("test-profile", {
      name: "Test",
    });

    ConfigProfiles.applyProfile("test-profile");

    expect(mockSaveAll).not.toHaveBeenCalled();
  });

  it("calls setOverridesFor for globalOverrides with _global key", () => {
    ConfigProfiles.createProfile("test-profile", {
      name: "Test",
      inference: { globalOverrides: { threads: 4, temperature: 0.7 } },
    });

    ConfigProfiles.applyProfile("test-profile");

    expect(mockSetOverridesFor).toHaveBeenCalledWith("_global", { threads: 4, temperature: 0.7 });
  });

  it("calls setOverridesFor for each preset-specific override", () => {
    ConfigProfiles.createProfile("test-profile", {
      name: "Test",
      inference: {
        presetOverrides: {
          "qwen3.5-9b-q8": { gpuLayers: 28, temperature: 0.5 },
          "qwen3.5-9b-q4km": { batchSize: 256 },
        },
      },
    });

    ConfigProfiles.applyProfile("test-profile");

    expect(mockSetOverridesFor).toHaveBeenCalledWith("qwen3.5-9b-q8", { gpuLayers: 28, temperature: 0.5 });
    expect(mockSetOverridesFor).toHaveBeenCalledWith("qwen3.5-9b-q4km", { batchSize: 256 });
  });

  it("calls setActivePresetId when profile has activePresetId", () => {
    ConfigProfiles.createProfile("test-profile", {
      name: "Test",
      inference: { activePresetId: "qwen3.5-9b-q8" },
    });

    ConfigProfiles.applyProfile("test-profile");

    expect(mockSetActivePresetId).toHaveBeenCalledWith("qwen3.5-9b-q8");
  });

  it("does not call setActivePresetId when activePresetId is null", () => {
    ConfigProfiles.createProfile("test-profile", {
      name: "Test",
      inference: { activePresetId: null },
    });

    ConfigProfiles.applyProfile("test-profile");

    expect(mockSetActivePresetId).not.toHaveBeenCalled();
  });

  it("calls setProxyUrl with the vpnProxy proxyUrl", () => {
    ConfigProfiles.createProfile("test-profile", {
      name: "Test",
      vpnProxy: { proxyUrl: "http://proxy.example.com:8080" },
    });

    ConfigProfiles.applyProfile("test-profile");

    expect(mockSetProxyUrl).toHaveBeenCalledWith("http://proxy.example.com:8080");
  });

  it("does not call setProxyUrl when vpnProxy is absent", () => {
    ConfigProfiles.createProfile("test-profile", {
      name: "Test",
    });

    ConfigProfiles.applyProfile("test-profile");

    expect(mockSetProxyUrl).not.toHaveBeenCalled();
  });

  it("calls setActiveVideoModel with the videoModel modelId", () => {
    ConfigProfiles.createProfile("test-profile", {
      name: "Test",
      videoModel: { modelId: "minimax-video-01" },
    });

    ConfigProfiles.applyProfile("test-profile");

    expect(mockSetActiveVideoModel).toHaveBeenCalledWith("minimax-video-01");
  });

  it("does not call setActiveVideoModel when videoModel is absent", () => {
    ConfigProfiles.createProfile("test-profile", {
      name: "Test",
    });

    ConfigProfiles.applyProfile("test-profile");

    expect(mockSetActiveVideoModel).not.toHaveBeenCalled();
  });

  it("calls saveLegacyAgentModelOverride for each agent entry", () => {
    ConfigProfiles.createProfile("test-profile", {
      name: "Test",
      agents: { research: "gpt-4", coding: "claude-3-opus" },
    });

    ConfigProfiles.applyProfile("test-profile");

    expect(mockSaveLegacyAgentModelOverride).toHaveBeenCalledWith("research", "gpt-4");
    expect(mockSaveLegacyAgentModelOverride).toHaveBeenCalledWith("coding", "claude-3-opus");
  });

  it("does not call saveLegacyAgentModelOverride when agents is absent", () => {
    ConfigProfiles.createProfile("test-profile", {
      name: "Test",
    });

    ConfigProfiles.applyProfile("test-profile");

    expect(mockSaveLegacyAgentModelOverride).not.toHaveBeenCalled();
  });

  it("returns builtinTools and externalSources and infrastructure in ApplyResult", () => {
    ConfigProfiles.createProfile("test-profile", {
      name: "Test",
      builtinTools: ["tool-a", "tool-b"],
      externalSources: [{ id: "src1", name: "Source 1", type: "mcp", url: "http://src1" }],
      infrastructure: [{ id: "srv1", name: "Server 1", type: "server", host: "192.168.1.1" }],
    });

    const result = ConfigProfiles.applyProfile("test-profile");

    expect(result.builtinTools).toEqual(["tool-a", "tool-b"]);
    expect(result.externalSources).toEqual([{ id: "src1", name: "Source 1", type: "mcp", url: "http://src1" }]);
    expect(result.infrastructure).toEqual([{ id: "srv1", name: "Server 1", type: "server", host: "192.168.1.1" }]);
  });

  it("throws when profile does not exist", () => {
    expect(() => ConfigProfiles.applyProfile("nonexistent")).toThrow('Profile "nonexistent" not found');
  });

  it("reports errors from apiKeys failure in ApplyResult.errors", () => {
    mockSaveAll.mockImplementation(() => {
      throw new Error("disk write failed");
    });

    ConfigProfiles.createProfile("test-profile", {
      name: "Test",
      apiKeys: { SYNTHETIC_API_KEY: "sk-test" },
    });

    const result = ConfigProfiles.applyProfile("test-profile");

    expect(result.errors).toContainEqual({ field: "apiKeys", message: expect.stringContaining("disk write failed") });
  });

  it("reports errors from inference failure in ApplyResult.errors", () => {
    mockSetOverridesFor.mockImplementation(() => {
      throw new Error("override failed");
    });

    ConfigProfiles.createProfile("test-profile", {
      name: "Test",
      inference: { globalOverrides: { threads: 4 } },
    });

    const result = ConfigProfiles.applyProfile("test-profile");

    expect(result.errors).toContainEqual({ field: "inference", message: expect.stringContaining("override failed") });
  });

  it("continues applying other settings when one field throws", () => {
    mockSetOverridesFor.mockImplementation(() => {
      throw new Error("override failed");
    });

    ConfigProfiles.createProfile("test-profile", {
      name: "Test",
      apiKeys: { SYNTHETIC_API_KEY: "sk-test" },
      inference: { globalOverrides: { threads: 4 } },
      vpnProxy: { proxyUrl: "http://proxy:8080" },
    });

    const result = ConfigProfiles.applyProfile("test-profile");

    // apiKeys should still be called (no error)
    expect(mockSaveAll).toHaveBeenCalled();
    // vpnProxy should still be called
    expect(mockSetProxyUrl).toHaveBeenCalledWith("http://proxy:8080");
    // error should be recorded
    expect(result.errors).toContainEqual({ field: "inference", message: expect.stringContaining("override failed") });
  });
});