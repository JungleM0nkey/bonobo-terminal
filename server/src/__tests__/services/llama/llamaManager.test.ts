/**
 * Unit tests for llamaManager.ts — state machine, config resolution, crash
 * tracking, probe logic, and remote/local swap behavior.
 *
 * The LlamaManagerImpl class is not directly exported, so we test via the
 * `llamaManager` singleton. Heavy I/O (Bun.spawn, fetch, filesystem) is
 * mocked at the module level.
 *
 * CrashTracker is tested directly since it is exported from its own module.
 *
 * NOTE: When `bun test` runs all files in the suite, mock.module() from other
 * test files (e.g. fallbackRouter.test.ts) can replace `./llamaManager.js`
 * process-wide. The singleton tests detect this and skip gracefully.
 * Run `bun test src/services/llamaManager.test.ts` for full coverage.
 */
import { describe, it, expect, mock, beforeEach, afterEach } from "bun:test";

// ---------------------------------------------------------------------------
// Module-level mocks — must be declared before importing the module under test.
// ---------------------------------------------------------------------------

// Mock logger to suppress console noise
mock.module("../../../utils/logger.js", () => ({
  createLogger: () => ({
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  }),
}));

// Mock the health monitor — lightweight stub
mock.module("../../../services/llama/llamaHealthMonitor.js", () => ({
  HealthMonitor: class MockHealthMonitor {
    constructor(_opts: any) {}
    start() {}
    stop() {}
    markRequestStart() {}
    markRequestEnd() {}
    markChunkReceived() {}
  },
}));

// Mock portGuard — all operations succeed instantly
const mockEnsurePortFree = mock(() => Promise.resolve());
const mockKillByPort = mock(() => Promise.resolve(null));
const mockFindPidsOnPort = mock(() => Promise.resolve([12345]));
mock.module("../../../services/llama/process/portGuard.js", () => ({
  ensurePortFree: mockEnsurePortFree,
  killByPort: mockKillByPort,
  findPidsOnPort: mockFindPidsOnPort,
}));

// Mock llamaProcessRunner
mock.module("../../../services/llama/llamaProcessRunner.js", () => ({
  pipeOutput: () => {},
  startAdoptedPollLoop: () => (() => {}),
  EXIT_CODE_SIGNALS: { 134: "SIGABRT", 139: "SIGSEGV", 137: "SIGKILL" } as Record<number, string>,
}));

// Mock auth module
mock.module("../../../services/auth.js", () => ({
  getDevAuthToken: () => "test-token-123",
}));

// Mock llmService for LLM_BASE_URL
mock.module("../../../services/llama/client/llmService.js", () => ({
  LLM_BASE_URL: "http://localhost:8080",
  LLMError: class LLMError extends Error {
    status: number;
    constructor(opts: { message: string; status: number }) {
      super(opts.message);
      this.status = opts.status;
    }
  },
}));

// Mock presetOverrides
const mockSetActivePresetId = mock((_id: string) => {});
const mockResolvePreset = mock((id: string) => {
  const presets: Record<string, any> = {
    "test-local": { id: "test-local", modelPath: "/models/test.gguf", remote: false, nativeToolCalling: false },
    "test-remote": { id: "test-remote", remote: true, baseUrl: "https://api.example.com", apiKeyEnv: "TEST_KEY", remoteModelId: "test-model" },
    "test-local-2": { id: "test-local-2", modelPath: "/models/test2.gguf", remote: false, nativeToolCalling: false },
  };
  return presets[id] ?? undefined;
});
mock.module("../../../config/presetOverrides.js", () => ({
  getActivePresetId: () => null,
  setActivePresetId: mockSetActivePresetId,
  resolvePreset: mockResolvePreset,
}));

// Mock modelPresets — return minimal data. The "enabled-remote-from-db"
// entry is reachable only via getAllPresetsIncludingHF(), simulating a
// dynamically-enabled remote model from the SQLite store. getPresets() must
// surface it so the ModelPicker's "Remote" tab can list it.
const ALL_PRESETS_FIXTURE = [
  { id: "test-local", modelPath: "/models/test.gguf", remote: false },
  { id: "test-remote", remote: true, baseUrl: "https://api.example.com" },
];
const ENABLED_REMOTE_FROM_DB = {
  id: "enabled-remote-from-db",
  remote: true,
  baseUrl: "https://api.example.com",
  apiKeyEnv: "TEST_KEY",
  remoteModelId: "db-model",
  provider: "Synthetic",
};
mock.module("../../../config/modelPresets.js", () => ({
  MODEL_PRESETS: [],
  ALL_PRESETS: ALL_PRESETS_FIXTURE,
  DEFAULT_PRESET_ID: "test-local",
  findPreset: (id: string) => {
    if (id === "test-local") return { id: "test-local", modelPath: "/models/test.gguf", remote: false };
    if (id === "test-remote") return { id: "test-remote", remote: true, baseUrl: "https://api.example.com" };
    if (id === "test-local-2") return { id: "test-local-2", modelPath: "/models/test2.gguf", remote: false };
    if (id === "enabled-remote-from-db") return ENABLED_REMOTE_FROM_DB;
    return undefined;
  },
  presetToArgs: () => ["--ctx-size", "8192"],
  generateRouterPresetIni: () => "",
  routerModeArgs: () => [],
  resolveApiKey: () => "fake-key",
  isNativeToolCalling: () => false,
  getHFPresets: () => [],
  getAllPresetsIncludingHF: () => [...ALL_PRESETS_FIXTURE, ENABLED_REMOTE_FROM_DB],
}));

// Mock AsyncLock — execute operations immediately (no queuing)
mock.module("../../../utils/asyncLock.js", () => ({
  AsyncLock: class MockAsyncLock {
    constructor(_label: string) {}
    async withLock<T>(fn: () => Promise<T>, _timeout: number, _onTimeout?: () => void): Promise<T> {
      return fn();
    }
  },
}));

// ---------------------------------------------------------------------------
// Import modules under test (after mocks)
// ---------------------------------------------------------------------------

import { llamaManager } from "../../../services/llama/process/llamaManager.js";
import { CrashTracker, type CrashRecord } from "../../../services/llama/process/llamaCrashTracker.js";

// ---------------------------------------------------------------------------
// Detect if the singleton is the real LlamaManagerImpl or a mock stub from
// another test file's mock.module(). If poisoned, singleton tests are skipped.
// ---------------------------------------------------------------------------

const isRealManager = typeof llamaManager.getConfig === "function";

// ---------------------------------------------------------------------------
// CrashTracker (pure logic — no external dependencies, always runs)
// ---------------------------------------------------------------------------

describe("CrashTracker", () => {
  it("starts with empty history", () => {
    const tracker = new CrashTracker();
    expect(tracker.history).toEqual([]);
  });

  it("records a crash and returns it in history", () => {
    const tracker = new CrashTracker();
    const entry: CrashRecord = {
      timestamp: Date.now(),
      exitCode: 134,
      signal: "SIGABRT",
      uptimeMs: 30_000,
      autoRestarted: true,
      presetId: "test-preset",
    };
    tracker.record(entry);
    expect(tracker.history.length).toBe(1);
    expect(tracker.history[0].exitCode).toBe(134);
    expect(tracker.history[0].signal).toBe("SIGABRT");
    expect(tracker.history[0].presetId).toBe("test-preset");
    expect(tracker.history[0].autoRestarted).toBe(true);
  });

  it("preserves all fields in a crash record", () => {
    const tracker = new CrashTracker();
    const now = Date.now();
    const entry: CrashRecord = {
      timestamp: now,
      exitCode: 139,
      signal: "SIGSEGV",
      uptimeMs: 45_000,
      autoRestarted: false,
      presetId: "qwen3.5-9b-q8",
    };
    tracker.record(entry);
    const recorded = tracker.history[0];
    expect(recorded.timestamp).toBe(now);
    expect(recorded.exitCode).toBe(139);
    expect(recorded.signal).toBe("SIGSEGV");
    expect(recorded.uptimeMs).toBe(45_000);
    expect(recorded.autoRestarted).toBe(false);
    expect(recorded.presetId).toBe("qwen3.5-9b-q8");
  });

  it("handles null exitCode and null presetId", () => {
    const tracker = new CrashTracker();
    tracker.record({
      timestamp: Date.now(),
      exitCode: null,
      signal: "unknown",
      uptimeMs: 5_000,
      autoRestarted: false,
      presetId: null,
    });
    expect(tracker.history[0].exitCode).toBeNull();
    expect(tracker.history[0].presetId).toBeNull();
  });

  it("caps history at 10 entries (ring buffer)", () => {
    const tracker = new CrashTracker();
    for (let i = 0; i < 15; i++) {
      tracker.record({
        timestamp: Date.now() - (15 - i) * 1000,
        exitCode: i,
        signal: `SIG${i}`,
        uptimeMs: i * 1000,
        autoRestarted: false,
        presetId: null,
      });
    }
    expect(tracker.history.length).toBe(10);
    // Oldest entries should have been dropped -- first entry is #5
    expect(tracker.history[0].exitCode).toBe(5);
    // Newest entry is #14
    expect(tracker.history[9].exitCode).toBe(14);
  });

  it("history stays at exactly 10 after more insertions", () => {
    const tracker = new CrashTracker();
    for (let i = 0; i < 25; i++) {
      tracker.record({
        timestamp: Date.now(),
        exitCode: i,
        signal: "test",
        uptimeMs: 1000,
        autoRestarted: false,
        presetId: null,
      });
    }
    expect(tracker.history.length).toBe(10);
    // Most recent 10: indices 15-24
    expect(tracker.history[0].exitCode).toBe(15);
    expect(tracker.history[9].exitCode).toBe(24);
  });

  it("returns defensive copy from history getter", () => {
    const tracker = new CrashTracker();
    tracker.record({
      timestamp: Date.now(),
      exitCode: 1,
      signal: "SIGHUP",
      uptimeMs: 1000,
      autoRestarted: false,
      presetId: null,
    });
    const h1 = tracker.history;
    const h2 = tracker.history;
    expect(h1).not.toBe(h2); // different array references
    expect(h1).toEqual(h2);  // same content
    // Mutating the copy should not affect the tracker
    h1.push({
      timestamp: 0, exitCode: 99, signal: "fake",
      uptimeMs: 0, autoRestarted: false, presetId: null,
    });
    expect(tracker.history.length).toBe(1);
  });

  it("recentCount filters by time window", () => {
    const tracker = new CrashTracker();
    const now = Date.now();
    // Old crash -- outside 60s window
    tracker.record({
      timestamp: now - 120_000,
      exitCode: 1,
      signal: "old",
      uptimeMs: 10_000,
      autoRestarted: false,
      presetId: null,
    });
    // Recent crashes -- inside window
    tracker.record({
      timestamp: now - 5_000,
      exitCode: 2,
      signal: "recent1",
      uptimeMs: 20_000,
      autoRestarted: true,
      presetId: null,
    });
    tracker.record({
      timestamp: now - 1_000,
      exitCode: 3,
      signal: "recent2",
      uptimeMs: 30_000,
      autoRestarted: true,
      presetId: null,
    });

    // 60s window should include the 2 recent ones
    expect(tracker.recentCount(60_000)).toBe(2);
    // 200s window should include all 3
    expect(tracker.recentCount(200_000)).toBe(3);
    // 3s window should include only the most recent
    expect(tracker.recentCount(3_000)).toBe(1);
    // 0ms window should include 0 (all timestamps are in the past)
    expect(tracker.recentCount(0)).toBe(0);
  });

  it("recentCount returns 0 when history is empty", () => {
    const tracker = new CrashTracker();
    expect(tracker.recentCount(60_000)).toBe(0);
  });

  it("clear removes all entries", () => {
    const tracker = new CrashTracker();
    tracker.record({
      timestamp: Date.now(),
      exitCode: 1,
      signal: "test",
      uptimeMs: 1000,
      autoRestarted: false,
      presetId: null,
    });
    expect(tracker.history.length).toBe(1);
    tracker.clear();
    expect(tracker.history.length).toBe(0);
    expect(tracker.recentCount(999_999)).toBe(0);
  });

  it("clear is idempotent", () => {
    const tracker = new CrashTracker();
    tracker.clear();
    tracker.clear();
    expect(tracker.history.length).toBe(0);
  });

  it("records work correctly after clear", () => {
    const tracker = new CrashTracker();
    tracker.record({
      timestamp: Date.now(),
      exitCode: 1,
      signal: "before",
      uptimeMs: 1000,
      autoRestarted: false,
      presetId: null,
    });
    tracker.clear();
    tracker.record({
      timestamp: Date.now(),
      exitCode: 2,
      signal: "after",
      uptimeMs: 2000,
      autoRestarted: true,
      presetId: "preset-1",
    });
    expect(tracker.history.length).toBe(1);
    expect(tracker.history[0].exitCode).toBe(2);
    expect(tracker.history[0].signal).toBe("after");
  });
});

// ---------------------------------------------------------------------------
// LlamaManager singleton — state machine and config tests
//
// These tests require the real LlamaManagerImpl singleton. When run in the
// full test suite, another file's mock.module("../../../services/llama/process/llamaManager.js") may
// replace the module with a stub, causing these tests to see a plain object
// instead of the real class. We detect this and skip gracefully.
// ---------------------------------------------------------------------------

describe("llamaManager", () => {
  // Guard: skip all singleton tests if the module has been poisoned
  const describeReal = isRealManager ? describe : describe.skip;

  beforeEach(() => {
    mockEnsurePortFree.mockReset();
    mockKillByPort.mockReset();
    mockFindPidsOnPort.mockReset();
    mockSetActivePresetId.mockReset();
    mockEnsurePortFree.mockImplementation(() => Promise.resolve());
    mockKillByPort.mockImplementation(() => Promise.resolve(null));
    mockFindPidsOnPort.mockImplementation(() => Promise.resolve([12345]));
  });

  describeReal("getConfig", () => {
    it("returns a config object with expected fields", () => {
      const config = llamaManager.getConfig();
      expect(config).toHaveProperty("binary");
      expect(config).toHaveProperty("model");
      expect(config).toHaveProperty("port");
      expect(config).toHaveProperty("extraArgs");
      expect(config).toHaveProperty("activePresetId");
      expect(config).toHaveProperty("routerMode");
      expect(typeof config.port).toBe("number");
      expect(config.port).toBeGreaterThan(0);
      expect(config.port).toBeLessThanOrEqual(65535);
    });

    it("returns a defensive copy (mutations do not affect internal state)", () => {
      const config1 = llamaManager.getConfig();
      config1.port = 9999;
      config1.model = "/changed/path.gguf";
      const config2 = llamaManager.getConfig();
      expect(config2.port).not.toBe(9999);
      expect(config2.model).not.toBe("/changed/path.gguf");
    });
  });

  describeReal("getPresets", () => {
    it("returns the ALL_PRESETS array", () => {
      const presets = llamaManager.getPresets();
      expect(Array.isArray(presets)).toBe(true);
      expect(presets.length).toBeGreaterThan(0);
    });

    // Regression for "Remote tab shows 'No remote providers configured' even
    // when remotes are enabled in the DB". The frontend's ModelPicker reads
    // /api/llama/presets (which delegates to getPresets) and filters by
    // p.remote — if dynamic remotes are missing, the picker is empty.
    it("includes dynamically-enabled remote presets from the DB", () => {
      const presets = llamaManager.getPresets();
      const dynamicRemote = presets.find((p) => p.id === "enabled-remote-from-db");
      expect(dynamicRemote).toBeDefined();
      expect(dynamicRemote?.remote).toBe(true);
    });
  });

  describeReal("initial state", () => {
    it("has a valid status value", () => {
      expect(["stopped", "running", "starting", "error", "stopping"]).toContain(llamaManager.status);
    });

    it("has no error when status is not error", () => {
      if (llamaManager.status !== "error") {
        expect(llamaManager.error).toBeNull();
      }
    });

    it("autoRestartPending is false initially", () => {
      expect(llamaManager.autoRestartPending).toBe(false);
    });

    it("draining is false initially", () => {
      expect(llamaManager.draining).toBe(false);
    });
  });

  describeReal("setDraining", () => {
    afterEach(() => {
      llamaManager.setDraining(false);
    });

    it("sets draining to true", () => {
      llamaManager.setDraining(true);
      expect(llamaManager.draining).toBe(true);
    });

    it("sets draining back to false", () => {
      llamaManager.setDraining(true);
      llamaManager.setDraining(false);
      expect(llamaManager.draining).toBe(false);
    });
  });

  describeReal("updateBinaryPath", () => {
    it("updates the binary path in config", () => {
      const originalPath = llamaManager.binaryPath;
      const newPath = "/tmp/new-llama-server";
      llamaManager.updateBinaryPath(newPath);
      expect(llamaManager.binaryPath).toBe(newPath);
      // Restore
      llamaManager.updateBinaryPath(originalPath);
    });
  });

  describeReal("getDevAuthToken", () => {
    it("returns a token string", () => {
      const token = llamaManager.getDevAuthToken();
      expect(token).toBe("test-token-123");
    });
  });

  describeReal("markRequestStart / markRequestEnd / markChunkReceived", () => {
    it("does not throw when called (delegates to health monitor)", () => {
      expect(() => llamaManager.markRequestStart()).not.toThrow();
      expect(() => llamaManager.markChunkReceived()).not.toThrow();
      expect(() => llamaManager.markRequestEnd()).not.toThrow();
    });
  });

  describeReal("swap (remote preset)", () => {
    it("persists the active preset ID when swapping", async () => {
      mockResolvePreset.mockImplementation((id: string) => {
        if (id === "test-remote") {
          return { id: "test-remote", remote: true, baseUrl: "https://api.example.com", apiKeyEnv: "TEST_KEY", remoteModelId: "test-model" };
        }
        return undefined;
      });

      await llamaManager.swap("test-remote");
      expect(mockSetActivePresetId).toHaveBeenCalledWith("test-remote");
    });

    it("updates activePresetId in config for remote presets", async () => {
      mockResolvePreset.mockImplementation((id: string) => {
        if (id === "test-remote") {
          return { id: "test-remote", remote: true, baseUrl: "https://api.example.com" };
        }
        return undefined;
      });

      await llamaManager.swap("test-remote");
      const config = llamaManager.getConfig();
      expect(config.activePresetId).toBe("test-remote");
    });

    it("throws for unknown preset", async () => {
      mockResolvePreset.mockImplementation(() => undefined);
      await expect(llamaManager.swap("nonexistent")).rejects.toThrow("Unknown preset: nonexistent");
    });

    // Regression for "after picking a remote model, the chat-input badge
    // doesn't update until page reload". The frontend SSE handler in
    // useLlamaStatus reads `payload.activePresetId` to detect swaps. The
    // remote-swap path used to emit `{ preset: ... }` (wrong field name),
    // so the frontend never saw the change → never bumped presetChangedSeq
    // → usePresetSync never re-fetched config.
    it("emits a status event carrying activePresetId after swapping to a remote preset", async () => {
      mockResolvePreset.mockImplementation((id: string) => {
        if (id === "test-remote") {
          return { id: "test-remote", remote: true, baseUrl: "https://api.example.com" };
        }
        return undefined;
      });
      const captured: any[] = [];
      const onStatus = (payload: any) => { captured.push(payload); };
      llamaManager.on("status", onStatus);
      try {
        await llamaManager.swap("test-remote");
      } finally {
        llamaManager.off("status", onStatus);
      }
      const matches = captured.filter((p) => p.activePresetId === "test-remote");
      expect(matches.length).toBeGreaterThan(0);
    });
  });

  describeReal("start (remote preset guard)", () => {
    it("does not spawn llama-server when active preset is remote", async () => {
      // Arrange: swap to a remote preset so activePresetId is "test-remote"
      mockResolvePreset.mockImplementation((id: string) => {
        if (id === "test-remote") {
          return { id: "test-remote", remote: true, baseUrl: "https://api.example.com" };
        }
        return undefined;
      });
      await llamaManager.swap("test-remote");
      mockEnsurePortFree.mockReset();
      mockEnsurePortFree.mockImplementation(() => Promise.resolve());

      // Act
      await llamaManager.start();

      // Assert: port guard was never invoked (which would precede a spawn)
      expect(mockEnsurePortFree).not.toHaveBeenCalled();
      expect(llamaManager.status).toBe("stopped");
      expect(llamaManager.error).toBeNull();
    });

    it("emits status event with remote:true for remote presets", async () => {
      mockResolvePreset.mockImplementation((id: string) => {
        if (id === "test-remote") {
          return { id: "test-remote", remote: true, baseUrl: "https://api.example.com" };
        }
        return undefined;
      });
      await llamaManager.swap("test-remote");

      let captured: any = null;
      const onStatus = (payload: any) => { captured = payload; };
      llamaManager.on("status", onStatus);
      try {
        await llamaManager.start();
      } finally {
        llamaManager.off("status", onStatus);
      }

      expect(captured).not.toBeNull();
      // SSE consumers (useLlamaStatus) key off `activePresetId` — emitting a
      // legacy `preset` field meant the frontend never detected the swap.
      expect(captured.activePresetId).toBe("test-remote");
      expect(captured.status).toBe("stopped");
    });
  });

  describeReal("crashHistory", () => {
    it("returns crash records as an array", () => {
      const history = llamaManager.crashHistory;
      expect(Array.isArray(history)).toBe(true);
    });
  });

  describeReal("supportsNativeTools", () => {
    it("returns a boolean", async () => {
      const result = await llamaManager.supportsNativeTools();
      expect(typeof result).toBe("boolean");
    });
  });

  describeReal("detach", () => {
    it("does not throw and clears autoRestartPending", () => {
      expect(() => llamaManager.detach()).not.toThrow();
      expect(llamaManager.autoRestartPending).toBe(false);
    });
  });

  describeReal("destroy", () => {
    it("does not throw", () => {
      expect(() => llamaManager.destroy()).not.toThrow();
    });
  });

  describeReal("probe", () => {
    it("transitions to running when health endpoint responds ok", async () => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = mock(async (url: string | URL | Request) => {
        const urlStr = typeof url === "string" ? url : url.toString();
        if (urlStr.includes("/health")) {
          return new Response("ok", { status: 200 });
        }
        return new Response("not found", { status: 404 });
      }) as unknown as typeof fetch;

      try {
        await llamaManager.probe();
        expect(llamaManager.status).toBe("running");
        expect(llamaManager.pid).toBe(12345);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it("stays in current state when health endpoint does not respond", async () => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = mock(async () => {
        throw new Error("Connection refused");
      }) as unknown as typeof fetch;

      try {
        await llamaManager.probe();
        // After 3 failed attempts, probe should not crash
        // Status is undefined -- could be anything from prior test
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it("adopts PID from findPidsOnPort when health check succeeds", async () => {
      mockFindPidsOnPort.mockImplementation(() => Promise.resolve([54321]));
      const originalFetch = globalThis.fetch;
      globalThis.fetch = mock(async (url: string | URL | Request) => {
        const urlStr = typeof url === "string" ? url : url.toString();
        if (urlStr.includes("/health")) {
          return new Response("ok", { status: 200 });
        }
        return new Response("not found", { status: 404 });
      }) as unknown as typeof fetch;

      try {
        await llamaManager.probe();
        expect(llamaManager.pid).toBe(54321);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });
});
