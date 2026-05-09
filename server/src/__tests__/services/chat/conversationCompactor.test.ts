import { describe, test, expect, mock } from "bun:test";
import type { ChatMessage } from "../../../types/index.js";

// ---------------------------------------------------------------------------
// Mock the summariser so tests do not depend on melmbox or a running LLM.
// ---------------------------------------------------------------------------
mock.module("../../../services/summarizerService.js", () => ({
  summarizeText: async (_text: string, _prompt: string, _max?: number) =>
    "Mocked summary of older conversation turns.",
  summarizeLocal: async (_text: string, _prompt: string, _max?: number) =>
    null,
}));

import {
  compactIfNeeded,
  SUMMARY_SENTINEL,
} from "../../../services/chat/context/conversationCompactor.js";
import { estimateMessagesTokens } from "../../../services/chat/context/index.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const sys: ChatMessage = { role: "system", content: "system prompt" };

const user = (text: string): ChatMessage => ({ role: "user", content: text });
const assistant = (text: string): ChatMessage => ({
  role: "assistant",
  content: text,
});

/**
 * Generate `n` user/assistant pairs. Each pair is ~152 tokens
 * (250 chars / 3.5 + 4 role overhead, times 2 messages).
 * 70 pairs = ~10640 tokens. Use SOFT_BUDGET_FOR_TEST (16384)
 * so 60% threshold = ~9830 tokens and 70 pairs will trigger compaction.
 */
const filler = (n: number): ChatMessage[] => {
  const msgs: ChatMessage[] = [];
  for (let i = 0; i < n; i++) {
    msgs.push({ role: "user", content: "q".repeat(250) } as ChatMessage);
    msgs.push({ role: "assistant", content: "a".repeat(250) } as ChatMessage);
  }
  return msgs;
};

/** Soft budget chosen so 70 filler pairs (~10640 tokens) exceed 60% threshold (~9830). */
const SOFT_BUDGET_FOR_TEST = 16384;

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("conversationCompactor", () => {
  test("skips when history is under 60% threshold", async () => {
    const msgs = [sys, user("hi"), assistant("hello")];
    const result = await compactIfNeeded(msgs, 32768);
    // No compaction -- same length
    expect(result.length).toBe(msgs.length);
  });

  test("compacts when history exceeds 60% threshold", async () => {
    const msgs = [sys, ...filler(70), user("latest question")];
    const result = await compactIfNeeded(msgs, SOFT_BUDGET_FOR_TEST);

    // Result should be shorter (some groups replaced by a single summary)
    expect(result.length).toBeLessThan(msgs.length);

    // Summary should exist
    const summaryMsg = result.find(
      (m) =>
        typeof m.content === "string" &&
        m.content.startsWith(SUMMARY_SENTINEL),
    );
    expect(summaryMsg).toBeDefined();
    expect(summaryMsg!.role).toBe("user");
  });

  test("absorbs existing summary into new one (exactly 1 summary after)", async () => {
    const oldSummary: ChatMessage = {
      role: "user",
      content: `${SUMMARY_SENTINEL} (turns 1-10)]\n\nOld summary text`,
    };
    const msgs = [sys, oldSummary, ...filler(70), user("latest")];
    const result = await compactIfNeeded(msgs, SOFT_BUDGET_FOR_TEST);

    // Exactly one summary should remain
    const summaries = result.filter(
      (m) =>
        typeof m.content === "string" &&
        m.content.startsWith(SUMMARY_SENTINEL),
    );
    expect(summaries.length).toBe(1);
  });

  test("never compacts recency window (last 4 groups before current turn)", async () => {
    // Build: system + 70 filler pairs + 4 recent exchanges + current turn
    const recent = [
      user("recent-q1"),
      assistant("recent-a1"),
      user("recent-q2"),
      assistant("recent-a2"),
      user("recent-q3"),
      assistant("recent-a3"),
      user("recent-q4"),
      assistant("recent-a4"),
    ];
    const msgs = [sys, ...filler(70), ...recent, user("latest")];
    const result = await compactIfNeeded(msgs, SOFT_BUDGET_FOR_TEST);

    // The recency window messages and current turn must survive
    const resultContents = result.map((m) =>
      typeof m.content === "string" ? m.content : "",
    );
    expect(resultContents).toContain("recent-q1");
    expect(resultContents).toContain("recent-a4");
    expect(resultContents).toContain("latest");
  });

  test("skips compaction when softBudget is 0", async () => {
    const msgs = [sys, ...filler(70), user("latest")];
    const result = await compactIfNeeded(msgs, 0);
    expect(result.length).toBe(msgs.length);
  });

  test("final user message always survives", async () => {
    const msgs = [sys, ...filler(70), user("the-final-question")];
    const result = await compactIfNeeded(msgs, SOFT_BUDGET_FOR_TEST);
    const last = result[result.length - 1];
    expect(last.content).toBe("the-final-question");
  });

  test("does not mutate the original messages array", async () => {
    const msgs = [sys, ...filler(70), user("latest")];
    const originalLength = msgs.length;
    const originalFirst = msgs[0];
    const originalLast = msgs[msgs.length - 1];

    await compactIfNeeded(msgs, SOFT_BUDGET_FOR_TEST);

    expect(msgs.length).toBe(originalLength);
    expect(msgs[0]).toBe(originalFirst);
    expect(msgs[msgs.length - 1]).toBe(originalLast);
  });

  test("summary is injected at index 1 (after system prompt)", async () => {
    const msgs = [sys, ...filler(70), user("latest")];
    const result = await compactIfNeeded(msgs, SOFT_BUDGET_FOR_TEST);

    // Index 0 = system prompt
    expect(result[0].role).toBe("system");
    expect(result[0].content).toBe("system prompt");

    // Index 1 = summary
    expect(result[1].role).toBe("user");
    expect(
      typeof result[1].content === "string" &&
        result[1].content.startsWith(SUMMARY_SENTINEL),
    ).toBe(true);
  });

  test("result is shorter in token count than original", async () => {
    const msgs = [sys, ...filler(70), user("latest")];
    const originalTokens = estimateMessagesTokens(msgs);
    const result = await compactIfNeeded(msgs, SOFT_BUDGET_FOR_TEST);
    const compactedTokens = estimateMessagesTokens(result);

    expect(compactedTokens).toBeLessThan(originalTokens);
  });
});
