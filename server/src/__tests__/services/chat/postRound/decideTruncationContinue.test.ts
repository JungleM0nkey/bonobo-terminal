import { describe, test, expect } from "bun:test";
import { decideTruncationContinue } from "../../../../services/chat/postRound/decideTruncationContinue.js";
import { RetryBudget } from "../../../../services/chat/shared/retryBudget.js";
import { MID_CODE_NUDGE } from "../../../../services/chat/shared/orchestratorMessages.js";
import type { PostRoundContext, RoundExecResult } from "../../../../services/chat/postRound/types.js";
import { RoundStateStore } from "../../../../services/chat/roundExecutor.js";
import type { ChatMessage } from "../../../../types/index.js";

// Truncation: end inside an unterminated ``` fence so isContentTruncated returns true.
const TRUNCATED = "Here is the snippet:\n```ts\nconst x = 1;\nconst y = ";

function makeResult(overrides: Partial<RoundExecResult> = {}): RoundExecResult {
  return {
    hasToolCalls: false,
    assistantContent: TRUNCATED,
    roundUsage: null,
    streamDone: true,
    finishReason: "stop",
    ...overrides,
  };
}

function makeRoundState(): RoundStateStore {
  return new RoundStateStore([]);
}

function makeCtx(overrides: Partial<PostRoundContext> = {}): PostRoundContext {
  const messages: ChatMessage[] = [{ role: "user", content: "hi" }];
  return {
    result: makeResult(),
    roundUsage: null,
    effectiveMaxTokens: 4096,
    currentMessages: messages,
    roundState: makeRoundState(),
    isFollowUpRound: false,
    isLocalRequest: true,
    remoteConfig: undefined,
    maxRoundsRemaining: 5,
    roundNumber: 1,
    conversationId: "test",
    logTag: "[test]",
    writeSSE: async () => {},
    retryBudget: new RetryBudget(),
    ...overrides,
  };
}

describe("decideTruncationContinue", () => {
  test("returns null when truncation budget already used", () => {
    const budget = new RetryBudget();
    budget.tryTruncation(); // exhaust
    const ctx = makeCtx({ retryBudget: budget });
    expect(decideTruncationContinue(ctx)).toBeNull();
    expect(ctx.currentMessages).toHaveLength(1);
  });

  test("returns continue and consumes budget when all gates pass", () => {
    const ctx = makeCtx();
    const decision = decideTruncationContinue(ctx);
    expect(decision).not.toBeNull();
    expect(decision!.kind).toBe("continue");
    expect(ctx.retryBudget.hasTruncationBudget()).toBe(false);
    expect(ctx.currentMessages).toHaveLength(3);
    expect(ctx.currentMessages[1]).toEqual({ role: "assistant", content: TRUNCATED });
    expect(ctx.currentMessages[2]).toEqual({ role: "user", content: MID_CODE_NUDGE });
  });

  test("returns null when finishReason is not 'stop'", () => {
    const ctx = makeCtx({ result: makeResult({ finishReason: "tool_calls" }) });
    expect(decideTruncationContinue(ctx)).toBeNull();
    expect(ctx.retryBudget.hasTruncationBudget()).toBe(true);
    expect(ctx.currentMessages).toHaveLength(1);
  });
});
