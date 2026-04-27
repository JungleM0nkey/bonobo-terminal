/**
 * Phase 10 — Outer error boundary audit.
 *
 * Verifies that when `finalizeStream` throws partway through emitting the
 * terminal frame (`usage` + `[DONE]`), the orchestrator does NOT re-emit
 * `error` + `[DONE]` from its outer catch block. Exactly one terminal-frame
 * sequence must be observable on the SSE stream.
 */
import { describe, it, expect, mock, beforeAll, afterAll } from "bun:test";

let orchestrateChat: typeof import("../../../services/chat/chatOrchestrator.js").orchestrateChat;

beforeAll(async () => {
  // Mock `runRoundLoop` to short-circuit straight to "finalized" so the
  // orchestrator advances to `finalizeStream`.
  await mock.module("../../../services/chat/roundLoop.js", () => ({
    runRoundLoop: async () => ({ kind: "finalized" }),
  }));

  // Mock `finalizeStream` to write the `usage` SSE frame, then throw before
  // emitting `[DONE]`. Without the Phase 10 guard, the outer catch would
  // emit an additional `error` + `[DONE]` -- a double terminal frame.
  // We must preserve the other exports of orchestrationPrep.ts since
  // chatOrchestrator imports several of them.
  const realPrep = await import("../../../services/chat/orchestrationPrep.js");
  await mock.module("../../../services/chat/orchestrationPrep.js", () => ({
    ...realPrep,
    finalizeStream: async (params: { writeSSE: (data: string) => Promise<void> }) => {
      await params.writeSSE(JSON.stringify({ type: "usage", usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } }));
      throw new Error("simulated finalizeStream failure");
    },
  }));

  ({ orchestrateChat } = await import("../../../services/chat/chatOrchestrator.js"));
});

afterAll(() => {
  mock.restore();
});

describe("orchestrateChat — Phase 10 outer error boundary", () => {
  it("emits exactly one terminal frame when finalizeStream throws mid-emit", async () => {
    const writes: string[] = [];

    await orchestrateChat({
      inputs: {
        messages: [{ role: "system", content: "sys" }, { role: "user", content: "hi" }],
        userMessage: "hi",
        samplingParams: { temperature: 0.7 } as any,
        nativeTools: false,
        tools: [],
        preset: null,
        remoteConfig: { baseUrl: "http://localhost", authHeader: "", modelId: "test" },
      },
      session: {
        cwd: "/tmp",
      },
      meta: {
        conversationId: "test-phase10",
        logTag: "[test]",
        writeSSE: async (data: string) => { writes.push(data); },
      },
    });

    // `[DONE]` should appear at most once.
    const doneCount = writes.filter((w) => w === "[DONE]").length;
    expect(doneCount).toBeLessThanOrEqual(1);

    // No `error` SSE should follow the partial `usage` frame, because
    // `finalizeAttempted` was true when the catch ran.
    const errorFrames = writes.filter((w) => {
      try {
        const obj = JSON.parse(w);
        return obj && obj.type === "error";
      } catch {
        return false;
      }
    });
    expect(errorFrames.length).toBe(0);
  });
});
