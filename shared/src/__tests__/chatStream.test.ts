/**
 * Round-trip tests for the chat SSE event union.
 *
 * Each fixture is a minimal example of one event variant the backend
 * emits over `POST /api/chat`. They confirm that the discriminated
 * union accepts every shape today's server can produce; if a payload
 * stops parsing the corresponding emit site has drifted from the
 * schema and BOTH the server and frontend should fail loudly.
 */

import { describe, expect, test } from "bun:test";
import {
  ChatSseEventSchema,
  type ChatSseEvent,
} from "../chatStream.js";

const fixtures: ChatSseEvent[] = [
  { type: "tools", names: ["read_file", "exec_command"] },
  { type: "content", content: "hello" },
  { type: "thinking", content: "let me think" },
  { type: "content_rollback", chars: 42 },
  {
    type: "tool_calls",
    calls: [{ id: "tc_1", name: "read_file", arguments: { path: "x" } }],
  },
  {
    type: "tool_call_delta",
    tool_call_id: "tc_1",
    name: "write_file",
    arg: "content",
    partial: "hello wo",
  },
  { type: "tool_executing", tool_call_id: "tc_1", name: "read_file" },
  {
    type: "tool_executing",
    tool_call_id: "tc_1",
    name: "read_file",
    status: "reading...",
  },
  {
    type: "tool_result",
    tool_call_id: "tc_1",
    result: { content: "ok", status: "success", toolCallId: "tc_1" },
  },
  { type: "tool_result", tool_call_id: "tc_1", result: "raw string result" },
  {
    type: "usage",
    usage: {
      prompt_tokens: 100,
      completion_tokens: 50,
      total_tokens: 150,
    },
  },
  {
    type: "round_usage",
    round: 1,
    promptTokens: 100,
    completionTokens: 50,
    ms: 1234,
  },
  { type: "fallback", from: "kimi-k2", reason: "rate_limit", retryAfter: 60 },
  { type: "rate_limit", error: "429 too many", retryAfter: 30 },
  { type: "auth_error", error: "invalid token", status: 401 },
  { type: "error", error: "stream stalled" },
  { type: "stream_warning", silentMs: 30_000, tier: "soft" },
  {
    type: "stream_warning",
    silentMs: 60_000,
    tier: "hard",
    message: "provider unresponsive",
  },
  {
    type: "install_progress",
    runId: "ir_abc",
    phase: "downloading",
    bytesDone: 12_000_000,
    bytesTotal: 50_000_000,
    message: "fetching shard 2/4",
  },
  { type: "install_progress", runId: "ir_abc", phase: "done" },
  {
    type: "install_progress",
    runId: "ir_def",
    phase: "awaiting_clarification",
    candidates: [
      {
        repoId: "Qwen/Qwen3-8B-Instruct-GGUF",
        trustTier: "official",
        variant: "Q4_K_M",
        paramsB: 8,
        fitsAtAll: true,
      },
    ],
  },
];

describe("ChatSseEventSchema", () => {
  for (const fixture of fixtures) {
    test(`accepts ${fixture.type}`, () => {
      const parsed = ChatSseEventSchema.parse(fixture);
      expect(parsed.type).toBe(fixture.type);
    });
  }

  test("rejects unknown event type", () => {
    const result = ChatSseEventSchema.safeParse({
      type: "definitely_not_a_real_event",
      foo: 1,
    });
    expect(result.success).toBe(false);
  });

  test("rejects content event missing content field", () => {
    const result = ChatSseEventSchema.safeParse({ type: "content" });
    expect(result.success).toBe(false);
  });

  test("preserves passthrough fields on usage event", () => {
    const parsed = ChatSseEventSchema.parse({
      type: "usage",
      usage: {
        prompt_tokens: 10,
        completion_tokens: 20,
        total_tokens: 30,
        provider_specific_field: "openrouter-cache-hit",
      },
    });
    if (parsed.type !== "usage") throw new Error("unexpected");
    expect(
      (parsed.usage as Record<string, unknown>).provider_specific_field,
    ).toBe("openrouter-cache-hit");
  });
});
