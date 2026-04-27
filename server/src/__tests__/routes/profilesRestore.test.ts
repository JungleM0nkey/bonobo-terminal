/**
 * Tests for POST /api/profiles/:id/restore route.
 *
 * The restore endpoint calls ConfigProfiles.applyProfile() which has side effects
 * (writing api-keys.json, preset-overrides.json, proxy-config.json, etc.).
 * We mock those dependencies so the route can be tested in isolation.
 */
import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";
import { existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import { initAuth } from "../../services/auth.js";
import { ConfigProfiles } from "../../config/configProfiles.js";
import { profilesRoutes } from "../../routes/projects/profiles.js";
import { SERVER_DATA_DIR } from "../../config/paths.js";

const PROFILES_PATH = join(SERVER_DATA_DIR, "config-profiles.json");

// ---------------------------------------------------------------------------
// Mocks for applyProfile side effects
// ---------------------------------------------------------------------------

const mockSaveAll = mock((_keys: Record<string, string>) => {});
const mockSetOverridesFor = mock((_id: string, _overrides: Record<string, unknown>) => {});
const mockSetActivePresetId = mock((_id: string) => {});
const mockSetProxyUrl = mock((_url: string | null) => {});
const mockSetActiveVideoModel = mock((_modelId: string) => true);
const mockSaveAgentOverride = mock((_agentId: string, _model: string) => {});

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

mock.module("../../services/agents/agentConfigService.js", () => ({
  saveAgentOverride: mockSaveAgentOverride,
  getAgentOverrides: mock(() => ({})),
  resetAgentOverride: mock(() => {}),
  AGENT_DEFS: [{ id: "research", defaultModel: "gpt-4" }],
}));

// ---------------------------------------------------------------------------
// Test app setup
// ---------------------------------------------------------------------------

let authToken: string;

const app = new Hono();

app.use("/api/*", async (c, next) => {
  const authHeader = c.req.header("Authorization");
  const token = authHeader?.replace("Bearer ", "");
  if (!token || token !== authToken) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  await next();
});

app.route("/api", profilesRoutes);

function clearProfileDiskData(): void {
  ConfigProfiles.invalidateCache();
  if (existsSync(PROFILES_PATH)) {
    unlinkSync(PROFILES_PATH);
  }
  try { if (existsSync(`${PROFILES_PATH}.bak`)) unlinkSync(`${PROFILES_PATH}.bak`); } catch { /* ignore */ }
  try { if (existsSync(`${PROFILES_PATH}.tmp`)) unlinkSync(`${PROFILES_PATH}.tmp`); } catch { /* ignore */ }
}

beforeEach(() => {
  process.env.TA_AUTH_TOKEN = "test-token";
  authToken = initAuth();
  clearProfileDiskData();
  mockSaveAll.mockReset();
  mockSetOverridesFor.mockReset();
  mockSetActivePresetId.mockReset();
  mockSetProxyUrl.mockReset();
  mockSetActiveVideoModel.mockReset();
  mockSaveAgentOverride.mockReset();
});

afterEach(() => {
  delete process.env.TA_AUTH_TOKEN;
  clearProfileDiskData();
});

function authHeaders(): Record<string, string> {
  return {
    Authorization: `Bearer ${authToken}`,
    "Content-Type": "application/json",
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("POST /api/profiles/:id/restore", () => {
  it("returns 401 without auth token", async () => {
    const res = await app.request("/api/profiles/test-id/restore", { method: "POST" });
    expect(res.status).toBe(401);
  });

  it("returns 400 for invalid profile ID", async () => {
    const res = await app.request("/api/profiles/foo~bar/restore", {
      method: "POST",
      headers: authHeaders(),
    });
    expect(res.status).toBe(400);
  });

  it("returns 404 when profile does not exist", async () => {
    const res = await app.request("/api/profiles/nonexistent/restore", {
      method: "POST",
      headers: authHeaders(),
    });
    expect(res.status).toBe(404);
    const body = await res.json() as { error: string };
    expect(body.error).toBe("Profile not found");
  });

  it("applies profile and returns frontend/builtinTools/externalSources/infrastructure", async () => {
    await app.request("/api/profiles", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        id: "restore-test",
        name: "Restore Test",
        frontend: { terminalTheme: "dark" },
        builtinTools: ["tool-a"],
        externalSources: [{ id: "src1", name: "Source 1", type: "mcp", url: "http://src1" }],
        infrastructure: [{ id: "srv1", name: "Server 1", type: "server", host: "192.168.1.1" }],
      }),
    });

    const res = await app.request("/api/profiles/restore-test/restore", {
      method: "POST",
      headers: authHeaders(),
    });

    expect(res.status).toBe(200);
    const body = await res.json() as {
      frontend?: { terminalTheme: string };
      builtinTools?: string[];
      externalSources?: Array<{ id: string; name: string; type: string; url?: string }>;
      infrastructure?: Array<{ id: string; name: string; type?: string; host?: string }>;
      errors: Array<{ field: string; message: string }>;
    };
    expect(body.frontend).toEqual({ terminalTheme: "dark" });
    expect(body.builtinTools).toEqual(["tool-a"]);
    expect(body.externalSources).toEqual([{ id: "src1", name: "Source 1", type: "mcp", url: "http://src1" }]);
    expect(body.infrastructure).toEqual([{ id: "srv1", name: "Server 1", type: "server", host: "192.168.1.1" }]);
    expect(body.errors).toHaveLength(0);
  });

  it("applies apiKeys via saveAll", async () => {
    await app.request("/api/profiles", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        id: "restore-api-keys",
        name: "Restore API Keys",
        apiKeys: { SYNTHETIC_API_KEY: "sk-test-456" },
      }),
    });

    const res = await app.request("/api/profiles/restore-api-keys/restore", {
      method: "POST",
      headers: authHeaders(),
    });

    expect(res.status).toBe(200);
    expect(mockSaveAll).toHaveBeenCalledWith({ SYNTHETIC_API_KEY: "sk-test-456" });
  });

  it("applies inference settings via setOverridesFor and setActivePresetId", async () => {
    await app.request("/api/profiles", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        id: "restore-inference",
        name: "Restore Inference",
        inference: {
          activePresetId: "qwen3.5-9b-q8",
          globalOverrides: { threads: 8 },
          presetOverrides: { "qwen3.5-9b-q8": { gpuLayers: 28 } },
        },
      }),
    });

    const res = await app.request("/api/profiles/restore-inference/restore", {
      method: "POST",
      headers: authHeaders(),
    });

    expect(res.status).toBe(200);
    expect(mockSetActivePresetId).toHaveBeenCalledWith("qwen3.5-9b-q8");
    expect(mockSetOverridesFor).toHaveBeenCalledWith("_global", { threads: 8 });
    expect(mockSetOverridesFor).toHaveBeenCalledWith("qwen3.5-9b-q8", { gpuLayers: 28 });
  });

  it("applies vpnProxy via setProxyUrl", async () => {
    await app.request("/api/profiles", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        id: "restore-vpn",
        name: "Restore VPN",
        vpnProxy: { proxyUrl: "http://proxy.example.com:8080" },
      }),
    });

    const res = await app.request("/api/profiles/restore-vpn/restore", {
      method: "POST",
      headers: authHeaders(),
    });

    expect(res.status).toBe(200);
    expect(mockSetProxyUrl).toHaveBeenCalledWith("http://proxy.example.com:8080");
  });

  it("applies videoModel via setActiveVideoModel", async () => {
    await app.request("/api/profiles", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        id: "restore-video",
        name: "Restore Video",
        videoModel: { modelId: "minimax-video-01" },
      }),
    });

    const res = await app.request("/api/profiles/restore-video/restore", {
      method: "POST",
      headers: authHeaders(),
    });

    expect(res.status).toBe(200);
    expect(mockSetActiveVideoModel).toHaveBeenCalledWith("minimax-video-01");
  });

  it("applies agents via saveAgentOverride", async () => {
    await app.request("/api/profiles", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        id: "restore-agents",
        name: "Restore Agents",
        agents: { research: "claude-3-opus" },
      }),
    });

    const res = await app.request("/api/profiles/restore-agents/restore", {
      method: "POST",
      headers: authHeaders(),
    });

    expect(res.status).toBe(200);
    expect(mockSaveAgentOverride).toHaveBeenCalledWith("research", "claude-3-opus");
  });

  it("returns errors array when applyProfile encounters failures", async () => {
    mockSaveAll.mockImplementation(() => {
      throw new Error("disk full");
    });

    await app.request("/api/profiles", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        id: "restore-error",
        name: "Restore Error",
        apiKeys: { SYNTHETIC_API_KEY: "sk-test" },
      }),
    });

    const res = await app.request("/api/profiles/restore-error/restore", {
      method: "POST",
      headers: authHeaders(),
    });

    expect(res.status).toBe(200);
    const body = await res.json() as { errors: Array<{ field: string; message: string }> };
    expect(body.errors).toContainEqual({ field: "apiKeys", message: expect.stringContaining("disk full") });
  });
});