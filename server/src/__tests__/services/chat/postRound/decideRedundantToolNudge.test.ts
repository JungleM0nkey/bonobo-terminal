import { describe, test, expect } from "bun:test";
import { decideRedundantToolNudge } from "../../../../services/chat/postRound/decideRedundantToolNudge.js";
import { RetryBudget } from "../../../../services/chat/shared/retryBudget.js";
import { REDUNDANT_TOOL_NUDGE_PREFIX } from "../../../../services/chat/shared/orchestratorMessages.js";
import { fingerprintToolCall } from "../../../../services/chat/utils/toolCallFingerprint.js";
import type { PostRoundContext, RoundExecResult } from "../../../../services/chat/postRound/types.js";
import { RoundStateStore } from "../../../../services/chat/roundExecutor.js";
import type { ChatMessage } from "../../../../types/index.js";

function makeResult(overrides: Partial<RoundExecResult> = {}): RoundExecResult {
  return {
    hasToolCalls: true,
    assistantContent: "",
    roundUsage: null,
    streamDone: true,
    finishReason: "tool_calls",
    ...overrides,
  };
}

interface SetupOpts {
  /** Override the args used by the current round's tool call. */
  currentArgs?: Record<string, unknown>;
  /** Override the prior round's recorded fingerprint args. */
  priorArgs?: Record<string, unknown>;
  /** Round numbers we say the fingerprint was seen in previously. */
  priorRounds?: number[];
  /** Round number to assign to the synthetic "current" round. */
  currentRound?: number;
  /** Preset the retry budget into the exhausted state. */
  exhaustBudget?: boolean;
  /** Mark the nudge already-fired before the call. */
  preMarkFired?: boolean;
}

function setup(opts: SetupOpts = {}) {
  const currentArgs = opts.currentArgs ?? { path: "neon-visualizer.html" };
  const priorArgs = opts.priorArgs ?? currentArgs;
  const priorRounds = opts.priorRounds ?? [7];
  const currentRound = opts.currentRound ?? 9;

  const roundState = new RoundStateStore([]);
  // Seed the historical fingerprint as if a prior round recorded it on success.
  const fp = fingerprintToolCall("read_file", priorArgs);
  for (const r of priorRounds) roundState.recordToolCallFingerprint(fp, r);
  if (opts.preMarkFired) roundState.markRedundantNudgeFired();

  const messages: ChatMessage[] = [
    { role: "user", content: "review the file" },
    {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: "call_redundant",
          type: "function",
          function: { name: "read_file", arguments: JSON.stringify(currentArgs) },
        },
      ],
    },
  ];

  const retryBudget = new RetryBudget();
  if (opts.exhaustBudget) retryBudget.tryNudge();

  const ctx: PostRoundContext = {
    result: makeResult(),
    roundUsage: null,
    effectiveMaxTokens: 4096,
    currentMessages: messages,
    roundState,
    isFollowUpRound: true,
    isLocalRequest: true,
    remoteConfig: undefined,
    maxRoundsRemaining: 1,
    roundNumber: currentRound,
    conversationId: "test",
    logTag: "[test]",
    writeSSE: async () => {},
    retryBudget,
  };
  return { ctx, roundState, retryBudget };
}

describe("decideRedundantToolNudge", () => {
  test("fires when the fingerprint matches a prior round inside the lookback window", () => {
    const { ctx, roundState, retryBudget } = setup({ priorRounds: [8], currentRound: 9 });
    const decision = decideRedundantToolNudge(ctx);
    expect(decision).not.toBeNull();
    expect(decision!.kind).toBe("continue");
    expect(ctx.currentMessages).toHaveLength(3);
    expect(ctx.currentMessages[2].content).toContain(REDUNDANT_TOOL_NUDGE_PREFIX);
    expect(ctx.currentMessages[2].content).toContain("read_file");
    expect(retryBudget.hasNudgeBudget()).toBe(false);
    expect(roundState.isRedundantNudgeFired()).toBe(true);
  });

  test("normalizes max_lines so different caps still trip the nudge", () => {
    const { ctx } = setup({
      priorArgs: { path: "x.ts", max_lines: 200 },
      currentArgs: { path: "x.ts", max_lines: 800 },
      priorRounds: [7],
      currentRound: 8,
    });
    expect(decideRedundantToolNudge(ctx)).not.toBeNull();
  });

  test("does not fire when args genuinely differ", () => {
    const { ctx } = setup({
      priorArgs: { path: "foo.ts" },
      currentArgs: { path: "bar.ts" },
      priorRounds: [7],
      currentRound: 8,
    });
    expect(decideRedundantToolNudge(ctx)).toBeNull();
  });

  test("does not fire when the prior round is older than the lookback window", () => {
    const { ctx } = setup({ priorRounds: [3], currentRound: 9 }); // gap of 6 > 3
    expect(decideRedundantToolNudge(ctx)).toBeNull();
  });

  test("does not fire when the nudge budget is exhausted", () => {
    const { ctx } = setup({ priorRounds: [8], currentRound: 9, exhaustBudget: true });
    expect(decideRedundantToolNudge(ctx)).toBeNull();
  });

  test("does not fire twice for the same request", () => {
    const { ctx } = setup({ priorRounds: [8], currentRound: 9, preMarkFired: true });
    expect(decideRedundantToolNudge(ctx)).toBeNull();
  });

  test("returns null when the round has no tool calls", () => {
    const { ctx } = setup();
    ctx.result = makeResult({ hasToolCalls: false });
    expect(decideRedundantToolNudge(ctx)).toBeNull();
  });

  test("ignores history entries from the current round itself", () => {
    // The fingerprint was ONLY recorded by the current round (no prior rounds).
    // The decider must not consider that a redundant repeat.
    const { ctx } = setup({ priorRounds: [9], currentRound: 9 });
    expect(decideRedundantToolNudge(ctx)).toBeNull();
  });
});
