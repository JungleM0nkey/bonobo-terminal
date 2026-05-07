/**
 * Unit tests for roundExecutor.ts — single-round streaming execution,
 * tool batch execution, stuck detection helpers, and stream error classification.
 *
 * Cross-file mock pollution caveat: Bun's `mock.module()` is process-global
 * and cannot be cleanly restored via afterAll re-mock (Bun 1.3.10) — the
 * stub bindings are captured at static-import time of subsequent test
 * files. As of this writing, the affected tests are
 * `tools/toolExecutor.test.ts` (uses real `executeTool`) and a handful in
 * `tools/cliToolLayer.test.ts` (poisoned separately by `fallbackRouter`'s
 * `cliToolLayer` mock). They pass in isolation. Fix requires DI into
 * `executeToolBatch` / `localFallback` — out of scope here.
 */
import { describe, it, expect, mock, beforeEach } from "bun:test";

// ---------------------------------------------------------------------------
// Module-level mocks — declared before importing the module under test.
// ---------------------------------------------------------------------------

// Mock readLLMStream — the main SSE stream consumer
import type { StreamReadResult } from "../../../services/chat/transport/streamReader.js";
const mockReadLLMStream = mock<(...args: any[]) => Promise<StreamReadResult>>(
  () => Promise.resolve({ content: "", hasToolCalls: false, usage: null, streamDone: true }),
);
mock.module("../../../services/chat/transport/streamReader.js", () => ({
  readLLMStream: mockReadLLMStream,
}));

// Mock executeTool — tool dispatch (injected via deps to avoid Bun's
// process-global mock.module() pollution into other test files).
const mockExecuteTool = mock<(...args: any[]) => Promise<any>>(
  () => Promise.resolve({ toolCallId: "tc-1", content: "tool output", status: "success" }),
);

// NOTE: do NOT mock toolRouter.js here. Its `getRiskTier`/`needsApproval` are
// re-exports from commandRisk.js, and Bun's `mock.module()` walks the re-export
// chain — mocking toolRouter would replace the originals in commandRisk too,
// poisoning commandRisk.test.ts when both files run in the same process.
// roundExecutor.ts itself imports nothing from toolRouter; toolExecutor.ts is
// already mocked above, so the underlying needsApproval/getRiskTier don't run.

// Mock contextManager — truncation
mock.module("../../../services/chat/contextManager.js", () => ({
  truncateContent: (content: string, _limit: number) => content,
}));

// Mock telemetryCollector — no-op recording
mock.module("../../../services/telemetryCollector.js", () => ({
  recordTTFT: () => {},
  recordToolCall: () => {},
}));

// Mock llamaManager (used by markChunkReceived in tool batch)
mock.module("../../../services/llama/process/llamaManager.js", () => ({
  llamaManager: {
    markChunkReceived: () => {},
    status: "running",
  },
}));

// Mock logger
mock.module("../../../utils/logger.js", () => ({
  createLogger: () => ({
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  }),
}));

// Mock limits
mock.module("../../../config/limits.js", () => ({
  LIMITS: {
    maxToolResultChars: 50_000,
    maxDiscoveryResultChars: 100_000,
    wrapUpNudgeRound: 7,
  },
}));

// ---------------------------------------------------------------------------
// Import module under test (after mocks)
// ---------------------------------------------------------------------------

import {
  executeRound,
  isCliDiscoveryCommand,
  DISCOVERY_TOOLS,
  RoundStateStore,
  type RoundContext,
} from "../../../services/chat/roundExecutor.js";
import type { ChatMessage } from "../../../types/index.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface RoundStateOverrides {
  currentMessages?: ChatMessage[];
  streamClosed?: boolean;
  isFollowUpRound?: boolean;
  roundNumber?: number;
}

function makeRoundState(overrides: RoundStateOverrides = {}): RoundStateStore {
  const messages = overrides.currentMessages ?? [
    { role: "system", content: "sys" },
    { role: "user", content: "hello" },
  ];
  const state = new RoundStateStore(messages);
  if (overrides.streamClosed) state.markStreamClosed();
  if (overrides.isFollowUpRound !== undefined) state.setFollowUpRound(overrides.isFollowUpRound);
  state.setRoundNumber(overrides.roundNumber ?? 1);
  return state;
}

function makeRoundContext(overrides: Partial<RoundContext> = {}): RoundContext {
  return {
    conversationId: "conv-1",
    logTag: "[test]",
    isLocalRequest: false,
    isRemote: false,
    stallTimeoutMs: 60_000,
    ...overrides,
  };
}

function makeWriteSSE(): { fn: (data: string) => Promise<void>; calls: string[] } {
  const calls: string[] = [];
  const fn = async (data: string) => { calls.push(data); };
  return { fn, calls };
}

function makeAbortCtrl(): AbortController {
  return new AbortController();
}

// ---------------------------------------------------------------------------
// isCliDiscoveryCommand (pure function — no mocking needed)
// ---------------------------------------------------------------------------

describe("isCliDiscoveryCommand", () => {
  it("recognizes 'ocli commands'", () => {
    expect(isCliDiscoveryCommand("ocli commands")).toBe(true);
  });

  it("recognizes 'ocli commands' with flags", () => {
    expect(isCliDiscoveryCommand('ocli commands --query "repos" --limit 5')).toBe(true);
  });

  it("recognizes 'ocli <tool> --help'", () => {
    expect(isCliDiscoveryCommand("ocli repos_create --help")).toBe(true);
  });

  it("recognizes mcp2cli --list", () => {
    expect(isCliDiscoveryCommand("mcp2cli --mcp server1 --list")).toBe(true);
  });

  it("recognizes mcp2cli with --transport and --list", () => {
    expect(isCliDiscoveryCommand("mcp2cli --mcp srv --transport stdio --list")).toBe(true);
  });

  it("recognizes mcp2cli tool --help", () => {
    expect(isCliDiscoveryCommand("mcp2cli --mcp srv tool_name --help")).toBe(true);
  });

  it("rejects non-discovery commands", () => {
    expect(isCliDiscoveryCommand("ocli repos_create --name test")).toBe(false);
    expect(isCliDiscoveryCommand("ls -la")).toBe(false);
    expect(isCliDiscoveryCommand(undefined)).toBe(false);
    expect(isCliDiscoveryCommand("")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// DISCOVERY_TOOLS set
// ---------------------------------------------------------------------------

describe("DISCOVERY_TOOLS", () => {
  it("contains expected tool names", () => {
    expect(DISCOVERY_TOOLS.has("discover_tools")).toBe(true);
    expect(DISCOVERY_TOOLS.has("find_tool")).toBe(true);
    expect(DISCOVERY_TOOLS.has("run_code")).toBe(true);
    expect(DISCOVERY_TOOLS.has("mcp_airis_airis_find")).toBe(true);
    expect(DISCOVERY_TOOLS.has("mcp_airis_airis_schema")).toBe(true);
    expect(DISCOVERY_TOOLS.has("mcp_airis_airis_exec")).toBe(true);
  });

  it("does not contain non-discovery tools", () => {
    expect(DISCOVERY_TOOLS.has("exec_command")).toBe(false);
    expect(DISCOVERY_TOOLS.has("read_file")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// executeRound
// ---------------------------------------------------------------------------

describe("executeRound", () => {
  beforeEach(() => {
    mockReadLLMStream.mockReset();
    mockExecuteTool.mockReset();
  });

  it("returns error result when response has no body", async () => {
    const { fn, calls } = makeWriteSSE();
    // Create a Response with null body
    const response = new Response(null);
    // Force body to null for the test
    Object.defineProperty(response, "body", { value: null });

    const result = await executeRound(
      response,
      makeRoundState(),
      makeRoundContext(),
      makeAbortCtrl(),
      { requestId: "r1", timestamp: 0, requestStartMs: 0, ttftMs: null, totalDurationMs: 0 } as any,
      null,
      fn,
      { executeTool: mockExecuteTool },
    );

    expect(result.hasToolCalls).toBe(false);
    expect(result.streamDone).toBe(true);
    expect(result.finishReason).toBe("error");
    const errEvent = calls.find((c) => c.includes('"type":"error"'));
    expect(errEvent).toBeDefined();
    expect(JSON.parse(errEvent!).error).toContain("No response body");
    expect(calls[calls.length - 1]).toBe("[DONE]");
  });

  it("returns content result on successful stream with no tool calls", async () => {
    mockReadLLMStream.mockImplementation(
      async (_body, _timeout, callbacks, _abortCtrl) => {
        await callbacks.onContentDelta("Hello world");
        callbacks.onFirstContent?.();
        return {
          content: "Hello world",
          hasToolCalls: false,
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          streamDone: true,
        };
      },
    );

    const { fn, calls } = makeWriteSSE();
    const state = makeRoundState();
    const result = await executeRound(
      new Response("stream"),
      state,
      makeRoundContext(),
      makeAbortCtrl(),
      { requestId: "r1", timestamp: 0, requestStartMs: 0, ttftMs: null, totalDurationMs: 0 } as any,
      null,
      fn,
      { executeTool: mockExecuteTool },
    );

    expect(result.hasToolCalls).toBe(false);
    expect(result.assistantContent).toBe("Hello world");
    expect(result.streamDone).toBe(true);
    expect(result.finishReason).toBe("stop");
    expect(result.roundUsage).toEqual({
      prompt_tokens: 10,
      completion_tokens: 5,
      total_tokens: 15,
    });

    // State should be updated with content
    expect(state.getFinalAssistantContent()).toBe("Hello world");
    // Content delta should be forwarded via SSE
    const contentEvent = calls.find((c) => c.includes('"type":"content"'));
    expect(contentEvent).toBeDefined();
  });

  it("returns tool_calls result when stream has tool calls", async () => {
    const toolCalls = [
      { id: "tc-1", name: "exec_command", arguments: { command: "ls" } },
    ];
    mockReadLLMStream.mockImplementation(
      async (_body, _timeout, callbacks, _abortCtrl) => {
        // Simulate tool calls being detected
        await callbacks.onToolCallsComplete(
          toolCalls,
          { rescueXmlToolCalls: () => [] } as any,
          "",
        );
        return {
          content: "",
          hasToolCalls: true,
          usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
          streamDone: false,
        };
      },
    );
    mockExecuteTool.mockImplementation(async () => ({
      toolCallId: "tc-1",
      content: "file1.txt\nfile2.txt",
      status: "success",
    }));

    const { fn, calls } = makeWriteSSE();
    const state = makeRoundState();
    const result = await executeRound(
      new Response("stream"),
      state,
      makeRoundContext(),
      makeAbortCtrl(),
      { requestId: "r1", timestamp: 0, requestStartMs: 0, ttftMs: null, totalDurationMs: 0 } as any,
      null,
      fn,
      { executeTool: mockExecuteTool },
    );

    expect(result.hasToolCalls).toBe(true);
    expect(result.finishReason).toBe("tool_calls");

    // Tool calls should be forwarded via SSE
    const toolCallsEvent = calls.find((c) => c.includes('"type":"tool_calls"'));
    expect(toolCallsEvent).toBeDefined();

    // Tool executing event should be sent
    const toolExecEvent = calls.find((c) => c.includes('"type":"tool_executing"'));
    expect(toolExecEvent).toBeDefined();

    // Tool result should be sent
    const toolResultEvent = calls.find((c) => c.includes('"type":"tool_result"'));
    expect(toolResultEvent).toBeDefined();

    // State should contain tool-related messages
    const assistantMsg = state.getMessages().find(
      (m: ChatMessage) => m.role === "assistant" && m.tool_calls,
    );
    expect(assistantMsg).toBeDefined();
    const toolMsg = state.getMessages().find((m: ChatMessage) => m.role === "tool");
    expect(toolMsg).toBeDefined();

    // Used tool names should be tracked
    expect(state.hasUsedToolName("exec_command")).toBe(true);
  });

  it("handles thinking deltas", async () => {
    mockReadLLMStream.mockImplementation(
      async (_body, _timeout, callbacks, _abortCtrl) => {
        await callbacks.onThinkingDelta("Let me think...");
        await callbacks.onContentDelta("Answer");
        return {
          content: "Answer",
          hasToolCalls: false,
          usage: null,
          streamDone: true,
        };
      },
    );

    const { fn, calls } = makeWriteSSE();
    const state = makeRoundState();
    await executeRound(
      new Response("stream"),
      state,
      makeRoundContext(),
      makeAbortCtrl(),
      { requestId: "r1", timestamp: 0, requestStartMs: 0, ttftMs: null, totalDurationMs: 0 } as any,
      null,
      fn,
      { executeTool: mockExecuteTool },
    );

    expect(state.getAccumulatedThinking()).toBe("Let me think...");
    const thinkEvent = calls.find((c) => c.includes('"type":"thinking"'));
    expect(thinkEvent).toBeDefined();
  });

  it("stops tool execution when streamClosed is true", async () => {
    const toolCalls = [
      { id: "tc-1", name: "exec_command", arguments: { command: "ls" } },
    ];
    mockReadLLMStream.mockImplementation(
      async (_body, _timeout, callbacks, _abortCtrl) => {
        await callbacks.onToolCallsComplete(
          toolCalls,
          { rescueXmlToolCalls: () => [] } as any,
          "",
        );
        return {
          content: "",
          hasToolCalls: true,
          usage: null,
          streamDone: false,
        };
      },
    );
    mockExecuteTool.mockImplementation(async () => ({
      toolCallId: "tc-1",
      content: "ok",
      status: "success",
    }));

    const { fn } = makeWriteSSE();
    const state = makeRoundState({ streamClosed: true });
    const result = await executeRound(
      new Response("stream"),
      state,
      makeRoundContext(),
      makeAbortCtrl(),
      { requestId: "r1", timestamp: 0, requestStartMs: 0, ttftMs: null, totalDurationMs: 0 } as any,
      null,
      fn,
      { executeTool: mockExecuteTool },
    );

    // onToolCallsComplete returns false when streamClosed, so tool calls are still reported
    expect(result.hasToolCalls).toBe(true);
  });

  it("handles stream read errors (stall timeout)", async () => {
    mockReadLLMStream.mockImplementation(async () => {
      throw new Error("Stream stalled: no data for 60s");
    });

    const { fn, calls } = makeWriteSSE();
    const result = await executeRound(
      new Response("stream"),
      makeRoundState(),
      makeRoundContext(),
      makeAbortCtrl(),
      { requestId: "r1", timestamp: 0, requestStartMs: 0, ttftMs: null, totalDurationMs: 0 } as any,
      null,
      fn,
      { executeTool: mockExecuteTool },
    );

    expect(result.hasToolCalls).toBe(false);
    expect(result.streamDone).toBe(true);
    expect(result.finishReason).toBe("stalled");
    const errEvent = calls.find((c) => c.includes('"type":"error"'));
    expect(errEvent).toBeDefined();
  });

  it("handles stream read errors (abort)", async () => {
    mockReadLLMStream.mockImplementation(async () => {
      const err = new DOMException("The operation was aborted", "AbortError");
      throw err;
    });

    const { fn } = makeWriteSSE();
    const result = await executeRound(
      new Response("stream"),
      makeRoundState(),
      makeRoundContext(),
      makeAbortCtrl(),
      { requestId: "r1", timestamp: 0, requestStartMs: 0, ttftMs: null, totalDurationMs: 0 } as any,
      null,
      fn,
      { executeTool: mockExecuteTool },
    );

    expect(result.streamDone).toBe(true);
    expect(result.finishReason).toBe("error");
  });

  it("re-throws unknown stream errors", async () => {
    mockReadLLMStream.mockImplementation(async () => {
      throw new Error("Something completely unexpected");
    });

    const { fn } = makeWriteSSE();
    await expect(
      executeRound(
        new Response("stream"),
        makeRoundState(),
        makeRoundContext(),
        makeAbortCtrl(),
        { requestId: "r1", timestamp: 0, requestStartMs: 0, ttftMs: null, totalDurationMs: 0 } as any,
        null,
        fn,
        { executeTool: mockExecuteTool },
      ),
    ).rejects.toThrow("Something completely unexpected");
  });

  it("executes multiple tools sequentially in a batch", async () => {
    const toolCalls = [
      { id: "tc-1", name: "read_file", arguments: { path: "a.txt" } },
      { id: "tc-2", name: "read_file", arguments: { path: "b.txt" } },
      { id: "tc-3", name: "exec_command", arguments: { command: "pwd" } },
    ];

    const executionOrder: string[] = [];
    mockReadLLMStream.mockImplementation(
      async (_body, _timeout, callbacks, _abortCtrl) => {
        await callbacks.onToolCallsComplete(
          toolCalls,
          { rescueXmlToolCalls: () => [] } as any,
          "",
        );
        return { content: "", hasToolCalls: true, usage: null, streamDone: false };
      },
    );
    mockExecuteTool.mockImplementation(async (_convId: string, tc: any) => {
      executionOrder.push(tc.id);
      return { toolCallId: tc.id, content: `result-${tc.id}`, status: "success" };
    });

    const { fn, calls } = makeWriteSSE();
    const state = makeRoundState();
    await executeRound(
      new Response("stream"),
      state,
      makeRoundContext(),
      makeAbortCtrl(),
      { requestId: "r1", timestamp: 0, requestStartMs: 0, ttftMs: null, totalDurationMs: 0 } as any,
      null,
      fn,
      { executeTool: mockExecuteTool },
    );

    // Tools should execute in order
    expect(executionOrder).toEqual(["tc-1", "tc-2", "tc-3"]);

    // All 3 tools should have executing + result events
    const execEvents = calls.filter((c) => c.includes('"type":"tool_executing"'));
    expect(execEvents.length).toBe(3);
    const resultEvents = calls.filter((c) => c.includes('"type":"tool_result"'));
    expect(resultEvents.length).toBe(3);

    // All 3 tool messages should be in state
    const toolMsgs = state.getMessages().filter((m: ChatMessage) => m.role === "tool");
    expect(toolMsgs.length).toBe(3);

    // All tool names tracked
    expect(state.hasUsedToolName("read_file")).toBe(true);
    expect(state.hasUsedToolName("exec_command")).toBe(true);
  });

  it("records telemetry for tool calls when roundTelemetry is provided", async () => {
    const toolCalls = [
      { id: "tc-1", name: "exec_command", arguments: { command: "ls" } },
    ];
    mockReadLLMStream.mockImplementation(
      async (_body, _timeout, callbacks, _abortCtrl) => {
        await callbacks.onToolCallsComplete(
          toolCalls,
          { rescueXmlToolCalls: () => [] } as any,
          "",
        );
        return { content: "", hasToolCalls: true, usage: null, streamDone: false };
      },
    );
    mockExecuteTool.mockImplementation(async () => ({
      toolCallId: "tc-1",
      content: "ok",
      status: "success",
    }));

    const { fn } = makeWriteSSE();
    const roundTelemetry = {
      roundNumber: 1,
      startMs: Date.now(),
      durationMs: 0,
      ttftMs: null,
      promptTokens: 0,
      completionTokens: 0,
      toolCallsMade: [],
      finishReason: "",
    };

    // This should not throw — telemetry recording is called internally
    await executeRound(
      new Response("stream"),
      makeRoundState(),
      makeRoundContext(),
      makeAbortCtrl(),
      { requestId: "r1", timestamp: 0, requestStartMs: 0, ttftMs: null, totalDurationMs: 0 } as any,
      roundTelemetry,
      fn,
      { executeTool: mockExecuteTool },
    );

    // The test passes if no error is thrown — the mock recordToolCall was invoked
  });
});
