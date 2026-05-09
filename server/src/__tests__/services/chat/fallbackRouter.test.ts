/**
 * Unit tests for fallbackRouter.ts — LLM request routing, remote-to-local
 * fallback, auto-restart retry, and per-round abort/timeout management.
 */
import { describe, it, expect, mock, beforeEach } from "bun:test";

// ---------------------------------------------------------------------------
// Module-level mocks — must be declared before importing the module under test.
// ---------------------------------------------------------------------------

const mockStreamChatCompletion = mock<(...args: any[]) => Promise<Response>>(
  () => Promise.resolve(new Response("ok")),
);

mock.module("../../../services/llama/client/llmService.js", () => ({
  streamChatCompletion: mockStreamChatCompletion,
  LLMError: class LLMError extends Error {
    status: number;
    retryAfter: number | null;
    isRateLimit: boolean;
    isRemote: boolean;
    constructor(opts: { message: string; status: number; retryAfter?: number | null; isRemote?: boolean }) {
      super(opts.message);
      this.name = "LLMError";
      this.status = opts.status;
      this.retryAfter = opts.retryAfter ?? null;
      this.isRateLimit = opts.status === 429;
      this.isRemote = opts.isRemote ?? false;
    }
  },
  LLM_BASE_URL: "http://localhost:8080",
}));

// Provide a minimal llamaManager mock that controls status/autoRestartPending
let mockLlamaStatus = "running";
let mockLlamaError: string | null = null;
let mockAutoRestartPending = false;
let mockSupportsNativeTools = false;

mock.module("../../../services/llama/process/llamaManager.js", () => ({
  llamaManager: {
    get status() { return mockLlamaStatus; },
    get error() { return mockLlamaError; },
    get autoRestartPending() { return mockAutoRestartPending; },
    supportsNativeTools: async () => mockSupportsNativeTools,
    markChunkReceived: () => {},
    // localFallback path calls getActivePreset() → llamaManager.getConfig().
    // Return an empty config so getActivePreset() yields null without throwing.
    getConfig: () => ({ activePresetId: null }),
    getPresets: () => [],
  },
}));

// Mock the image stripping utility (used by the image-retry path)
mock.module("../../../utils/imageResize.js", () => ({
  stripImageContent: (msgs: any[]) =>
    msgs.map((m: any) => ({ ...m, content: typeof m.content === "string" ? m.content : "stripped" })),
}));

// Mock buildSystemPrompt (used when falling back to local)
mock.module("../../../services/systemPrompt.js", () => ({
  buildSystemPrompt: () => "mock system prompt",
}));

// CLI tool layer (used by local fallback) is now injected via deps to avoid
// Bun's process-global mock.module() pollution into other test files.
const mockCliToolDeps = {
  getCliToolContext: () => "",
  shouldInjectCliContext: () => false,
};

// Mock orchestrationPrep utilities
let mockWaitForModelReady = true;
mock.module("../../../services/chat/orchestrationPrep.js", () => ({
  isConnectionError: (_err: unknown, rawMsg: string) =>
    rawMsg.includes("ECONNREFUSED") || rawMsg.includes("fetch failed"),
  waitForModelReady: async () => mockWaitForModelReady,
  SWAP_WAIT_TIMEOUT_MS: 30_000,
}));

// Mock logger to suppress console noise in tests
mock.module("../../../utils/logger.js", () => ({
  createLogger: () => ({
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  }),
}));

// Mock limits (use sensible test defaults)
mock.module("../../../config/limits.js", () => ({
  LIMITS: {
    maxCompletionTokens: 4096,
    localStallTimeoutMs: 30_000,
    remoteStallTimeoutMs: 120_000,
    localRoundTimeoutMs: 120_000,
    remoteRoundTimeoutMs: 300_000,
  },
}));

// ---------------------------------------------------------------------------
// Import module under test (after mocks)
// ---------------------------------------------------------------------------

import {
  attemptLLMRequest,
  createRoundAbortController,
  getStreamConfig,
  type LLMRequestParams,
  type FallbackContext,
} from "../../../services/chat/fallbackRouter.js";

// Re-import the mocked LLMError so we can construct instances
const { LLMError } = await import("../../../services/llama/client/llmService.js");

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeParams(overrides: Partial<LLMRequestParams> = {}): LLMRequestParams {
  return {
    messages: [{ role: "system", content: "sys" }, { role: "user", content: "hi" }],
    tools: [],
    nativeTools: false,
    samplingParams: {},
    model: "test-model",
    isFollowUpRound: false,
    disableThinking: false,
    signal: new AbortController().signal,
    ...overrides,
  };
}

function makeFallbackCtx(): FallbackContext {
  return {
    cwd: "/tmp",
    tools: [],
    userMessage: "hello",
    model: "local-model",
  };
}

function makeWriteSSE(): { fn: (data: string) => Promise<void>; calls: string[] } {
  const calls: string[] = [];
  const fn = async (data: string) => { calls.push(data); };
  return { fn, calls };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("getStreamConfig", () => {
  it("returns local timeouts when no remote config", () => {
    const cfg = getStreamConfig(undefined, false);
    expect(cfg.stallTimeoutMs).toBe(60_000);
    expect(cfg.roundTimeoutMs).toBe(120_000);
    // maxCompletionTokens from LIMITS (not follow-up cap)
    expect(cfg.effectiveMaxTokens).toBeGreaterThan(0);
  });

  it("returns remote timeouts when remote config is present", () => {
    const remote = { baseUrl: "https://api.example.com", authHeader: "Bearer x", modelId: "m" };
    const cfg = getStreamConfig(remote, false);
    expect(cfg.stallTimeoutMs).toBe(180_000);
    expect(cfg.roundTimeoutMs).toBe(300_000);
  });

  it("caps effectiveMaxTokens on follow-up rounds", () => {
    const cfg = getStreamConfig(undefined, true);
    expect(cfg.effectiveMaxTokens).toBe(4096);
  });
});

describe("createRoundAbortController", () => {
  it("creates controller that aborts after timeout", async () => {
    const { controller } = createRoundAbortController(50);
    expect(controller.signal.aborted).toBe(false);
    await new Promise((r) => setTimeout(r, 100));
    expect(controller.signal.aborted).toBe(true);
  });

  it("clearTimer prevents the abort from firing", async () => {
    const { controller, clearTimer } = createRoundAbortController(50);
    clearTimer();
    await new Promise((r) => setTimeout(r, 100));
    expect(controller.signal.aborted).toBe(false);
  });

  it("external abort clears the internal timer (no leak)", () => {
    const { controller } = createRoundAbortController(60_000);
    // Manually abort — should not throw or leak
    controller.abort(new Error("manual"));
    expect(controller.signal.aborted).toBe(true);
  });
});

describe("attemptLLMRequest", () => {
  beforeEach(() => {
    mockLlamaStatus = "running";
    mockLlamaError = null;
    mockAutoRestartPending = false;
    mockSupportsNativeTools = false;
    mockWaitForModelReady = true;
    mockStreamChatCompletion.mockReset();
  });

  it("returns ok:true on successful response", async () => {
    const mockResponse = new Response("streaming data");
    mockStreamChatCompletion.mockImplementation(() => Promise.resolve(mockResponse));

    const { fn, calls } = makeWriteSSE();
    const result = await attemptLLMRequest(
      makeParams(),
      makeFallbackCtx(),
      fn,
      "[test]",
      "conv-1",
      mockCliToolDeps,
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.response).toBe(mockResponse);
    }
    expect(calls.length).toBe(0); // No SSE error events
  });

  it("throws when local model is not running (fast-fail)", async () => {
    mockLlamaStatus = "error";
    mockLlamaError = "Process exited with code 134";

    const { fn } = makeWriteSSE();
    await expect(
      attemptLLMRequest(makeParams(), makeFallbackCtx(), fn, "[test]", "conv-1", mockCliToolDeps),
    ).rejects.toThrow("Model is error: Process exited with code 134");
  });

  it("does not fast-fail for remote requests when local is down", async () => {
    mockLlamaStatus = "error";
    const mockResponse = new Response("remote ok");
    mockStreamChatCompletion.mockImplementation(() => Promise.resolve(mockResponse));

    const { fn } = makeWriteSSE();
    const params = makeParams({
      remoteConfig: { baseUrl: "https://api.example.com", authHeader: "Bearer x", modelId: "remote-model" },
    });
    const result = await attemptLLMRequest(params, makeFallbackCtx(), fn, "[test]", "conv-1", mockCliToolDeps);
    expect(result.ok).toBe(true);
  });

  it("falls back to local on remote 429 rate limit", async () => {
    mockLlamaStatus = "running";
    const localResponse = new Response("local response");
    let callCount = 0;
    mockStreamChatCompletion.mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        throw new LLMError({ message: "Rate limited", status: 429, isRemote: true });
      }
      return Promise.resolve(localResponse);
    });

    const { fn, calls } = makeWriteSSE();
    const params = makeParams({
      remoteConfig: { baseUrl: "https://api.example.com", authHeader: "Bearer x", modelId: "remote-model" },
    });
    const result = await attemptLLMRequest(params, makeFallbackCtx(), fn, "[test]", "conv-1", mockCliToolDeps);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.response).toBe(localResponse);
    }
    // Should have sent a fallback SSE event
    const fallbackEvent = calls.find((c) => c.includes('"type":"fallback"'));
    expect(fallbackEvent).toBeDefined();
    expect(JSON.parse(fallbackEvent!).reason).toBe("rate_limit");
  });

  it("falls back to local on remote 500 server error", async () => {
    mockLlamaStatus = "running";
    const localResponse = new Response("local fallback");
    let callCount = 0;
    mockStreamChatCompletion.mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        throw new LLMError({ message: "Internal Server Error", status: 500, isRemote: true });
      }
      return Promise.resolve(localResponse);
    });

    const { fn, calls } = makeWriteSSE();
    const params = makeParams({
      remoteConfig: { baseUrl: "https://api.example.com", authHeader: "Bearer x", modelId: "remote-model" },
    });
    const result = await attemptLLMRequest(params, makeFallbackCtx(), fn, "[test]", "conv-1", mockCliToolDeps);

    expect(result.ok).toBe(true);
    const fallbackEvent = calls.find((c) => c.includes('"type":"fallback"'));
    expect(fallbackEvent).toBeDefined();
    expect(JSON.parse(fallbackEvent!).reason).toBe("error_500");
  });

  it("does not fall back when local model is also down", async () => {
    mockLlamaStatus = "error";
    mockStreamChatCompletion.mockImplementation(() => {
      throw new LLMError({ message: "Rate limited", status: 429, isRemote: true });
    });

    const { fn, calls } = makeWriteSSE();
    const params = makeParams({
      remoteConfig: { baseUrl: "https://api.example.com", authHeader: "Bearer x", modelId: "remote-model" },
    });
    const result = await attemptLLMRequest(params, makeFallbackCtx(), fn, "[test]", "conv-1", mockCliToolDeps);

    // Should report the rate limit error directly (no local fallback available)
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errorHandled).toBe(true);
    }
    const rateLimitEvent = calls.find((c) => c.includes('"type":"rate_limit"'));
    expect(rateLimitEvent).toBeDefined();
  });

  it("handles auth error (401) on remote — sends auth_error SSE", async () => {
    mockStreamChatCompletion.mockImplementation(() => {
      throw new LLMError({ message: "Unauthorized", status: 401, isRemote: true });
    });

    const { fn, calls } = makeWriteSSE();
    const params = makeParams({
      remoteConfig: { baseUrl: "https://api.example.com", authHeader: "Bearer bad", modelId: "remote-model" },
    });
    const result = await attemptLLMRequest(params, makeFallbackCtx(), fn, "[test]", "conv-1", mockCliToolDeps);

    expect(result.ok).toBe(false);
    const authEvent = calls.find((c) => c.includes('"type":"auth_error"'));
    expect(authEvent).toBeDefined();
    expect(JSON.parse(authEvent!).status).toBe(401);
    expect(calls[calls.length - 1]).toBe("[DONE]");
  });

  it("handles auth error (403) on remote — sends auth_error SSE", async () => {
    mockStreamChatCompletion.mockImplementation(() => {
      throw new LLMError({ message: "Forbidden", status: 403, isRemote: true });
    });

    const { fn, calls } = makeWriteSSE();
    const params = makeParams({
      remoteConfig: { baseUrl: "https://api.example.com", authHeader: "Bearer bad", modelId: "remote-model" },
    });
    const result = await attemptLLMRequest(params, makeFallbackCtx(), fn, "[test]", "conv-1", mockCliToolDeps);

    expect(result.ok).toBe(false);
    const authEvent = calls.find((c) => c.includes('"type":"auth_error"'));
    expect(authEvent).toBeDefined();
    expect(JSON.parse(authEvent!).status).toBe(403);
  });

  it("retries after auto-restart when connection error + autoRestartPending", async () => {
    mockAutoRestartPending = true;
    mockWaitForModelReady = true;
    const recoveredResponse = new Response("recovered");
    let callCount = 0;
    mockStreamChatCompletion.mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        throw new Error("fetch failed: ECONNREFUSED");
      }
      return Promise.resolve(recoveredResponse);
    });

    const { fn, calls } = makeWriteSSE();
    const result = await attemptLLMRequest(
      makeParams(),
      makeFallbackCtx(),
      fn,
      "[test]",
      "conv-1",
      mockCliToolDeps,
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.response).toBe(recoveredResponse);
    }
    // Should have sent a "waiting for auto-restart" content message
    const waitMsg = calls.find((c) => c.includes("auto-restart"));
    expect(waitMsg).toBeDefined();
  });

  it("reports error when auto-restart recovery times out", async () => {
    mockAutoRestartPending = true;
    mockWaitForModelReady = false; // Recovery fails
    mockStreamChatCompletion.mockImplementation(() => {
      throw new Error("fetch failed: ECONNREFUSED");
    });

    const { fn, calls } = makeWriteSSE();
    const result = await attemptLLMRequest(
      makeParams(),
      makeFallbackCtx(),
      fn,
      "[test]",
      "conv-1",
      mockCliToolDeps,
    );

    expect(result.ok).toBe(false);
    const errorEvent = calls.find((c) => c.includes('"type":"error"'));
    expect(errorEvent).toBeDefined();
    expect(JSON.parse(errorEvent!).error).toContain("auto-restart failed");
    expect(calls[calls.length - 1]).toBe("[DONE]");
  });

  it("reports non-recoverable connection error as user-friendly message", async () => {
    mockAutoRestartPending = false;
    mockStreamChatCompletion.mockImplementation(() => {
      throw new Error("fetch failed: ECONNREFUSED");
    });

    const { fn, calls } = makeWriteSSE();
    const result = await attemptLLMRequest(
      makeParams(),
      makeFallbackCtx(),
      fn,
      "[test]",
      "conv-1",
      mockCliToolDeps,
    );

    expect(result.ok).toBe(false);
    const errorEvent = calls.find((c) => c.includes('"type":"error"'));
    expect(errorEvent).toBeDefined();
    expect(JSON.parse(errorEvent!).error).toContain("Model unavailable");
    expect(calls[calls.length - 1]).toBe("[DONE]");
  });

  it("reports non-connection error with raw message", async () => {
    mockStreamChatCompletion.mockImplementation(() => {
      throw new Error("Unexpected token in JSON at position 42");
    });

    const { fn, calls } = makeWriteSSE();
    const result = await attemptLLMRequest(
      makeParams(),
      makeFallbackCtx(),
      fn,
      "[test]",
      "conv-1",
      mockCliToolDeps,
    );

    expect(result.ok).toBe(false);
    const errorEvent = calls.find((c) => c.includes('"type":"error"'));
    expect(errorEvent).toBeDefined();
    expect(JSON.parse(errorEvent!).error).toContain("Unexpected token");
  });
});
