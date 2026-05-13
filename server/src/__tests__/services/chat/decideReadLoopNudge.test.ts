/**
 * Unit tests for decideReadLoopNudge (Phase D2, 2026-05-13).
 *
 * Threshold-based detector that nudges the model when read-call pressure
 * stays high across rounds without expanding the set of files touched.
 */

import { describe, it, expect } from "bun:test";
import { RoundStateStore } from "../../../services/chat/round/roundState.js";
import { RetryBudget } from "../../../services/chat/shared/retryBudget.js";
import { decideReadLoopNudge } from "../../../services/chat/postRound/decideReadLoopNudge.js";
import type { PostRoundContext } from "../../../services/chat/postRound/types.js";

function makeCtx(
  state: RoundStateStore,
  budget: RetryBudget,
  roundNumber: number,
): PostRoundContext {
  return {
    result: { hasToolCalls: true, assistantContent: "", roundUsage: null, streamDone: false, finishReason: "tool_calls" },
    roundUsage: null,
    effectiveMaxTokens: 4096,
    currentMessages: state.getMessages(),
    roundState: state,
    isFollowUpRound: false,
    isLocalRequest: false,
    remoteConfig: undefined,
    maxRoundsRemaining: 10,
    roundNumber,
    conversationId: "test",
    logTag: "[test]",
    writeSSE: async () => {},
    retryBudget: budget,
  };
}

describe("decideReadLoopNudge", () => {
  it("fires when 6 reads cover only 3 unique paths across 4 rounds", () => {
    const state = new RoundStateStore([]);
    const budget = new RetryBudget();
    // Simulate 4 rounds: each opens a bucket, records 2 reads on the same
    // small path set.
    for (let r = 1; r <= 4; r++) {
      state.setRoundNumber(r);
      state.startReadRoundBucket();
      // 2 reads per round → 8 total; only 3 unique paths.
      state.recordReadInCurrentRound("/a");
      state.recordReadInCurrentRound("/b");
    }
    // Add one more so paths == 3 (was 2, add /c on the 4th round).
    state.recordReadInCurrentRound("/c");

    const result = decideReadLoopNudge(makeCtx(state, budget, 4));
    expect(result).not.toBeNull();
    if (result?.kind === "continue") {
      const last = result.messages[result.messages.length - 1];
      expect(last.role).toBe("user");
      expect(String(last.content)).toContain("[System]");
      expect(String(last.content)).toContain("read");
    }
    // Single-shot — once fired, subsequent calls return null.
    expect(decideReadLoopNudge(makeCtx(state, budget, 5))).toBeNull();
  });

  it("does NOT fire when reads span many unique paths", () => {
    const state = new RoundStateStore([]);
    const budget = new RetryBudget();
    for (let r = 1; r <= 4; r++) {
      state.setRoundNumber(r);
      state.startReadRoundBucket();
      state.recordReadInCurrentRound(`/file-${r}-a`);
      state.recordReadInCurrentRound(`/file-${r}-b`);
    }
    // 8 reads but 8 unique paths — exploration, not a loop.
    expect(decideReadLoopNudge(makeCtx(state, budget, 4))).toBeNull();
  });

  it("does NOT fire when fewer than 6 reads in the window", () => {
    const state = new RoundStateStore([]);
    const budget = new RetryBudget();
    for (let r = 1; r <= 4; r++) {
      state.setRoundNumber(r);
      state.startReadRoundBucket();
    }
    state.recordReadInCurrentRound("/a");
    state.recordReadInCurrentRound("/b");
    expect(decideReadLoopNudge(makeCtx(state, budget, 4))).toBeNull();
  });

  it("does NOT fire when nudge budget already spent", () => {
    const state = new RoundStateStore([]);
    const budget = new RetryBudget();
    budget.tryNudge(); // simulate earlier nudge winning
    for (let r = 1; r <= 4; r++) {
      state.setRoundNumber(r);
      state.startReadRoundBucket();
      state.recordReadInCurrentRound("/a");
      state.recordReadInCurrentRound("/b");
    }
    expect(decideReadLoopNudge(makeCtx(state, budget, 4))).toBeNull();
  });

  it("does NOT fire when round has no tool calls (model already returned content)", () => {
    const state = new RoundStateStore([]);
    const budget = new RetryBudget();
    for (let r = 1; r <= 4; r++) {
      state.setRoundNumber(r);
      state.startReadRoundBucket();
      state.recordReadInCurrentRound("/a");
      state.recordReadInCurrentRound("/b");
    }
    const ctx = makeCtx(state, budget, 4);
    ctx.result = { ...ctx.result, hasToolCalls: false, finishReason: "stop" };
    expect(decideReadLoopNudge(ctx)).toBeNull();
  });
});
