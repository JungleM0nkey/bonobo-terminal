import { describe, test, expect, mock } from "bun:test";
import type { ChatMessage } from "../../types/index.js";

// Mock summarizers to return null, forcing truncation fallback in the ager
// and skip-compaction fallback in the compactor. Must be declared before the
// dynamic imports below so bun:test's module mock intercepts the module.
mock.module("../../services/summarizer/index.js", () => ({
  summarizeText: async () => null,
  summarizeLocal: async () => null,
  summarizeMessages: async () => null,
  isSummarizerAvailable: async () => false,
}));

const { ageToolResults } = await import("../../services/chat/context/toolResultAger.js");
const { compactIfNeeded } = await import(
  "../../services/chat/context/conversationCompactor.js"
);
const { estimateMessagesTokens } = await import("../../services/chat/context/index.js");

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const sys = (content = "You are a helpful assistant."): ChatMessage =>
  ({ role: "system", content }) as ChatMessage;

const user = (content: string): ChatMessage =>
  ({ role: "user", content }) as ChatMessage;

const assistant = (content: string, toolCallId?: string): ChatMessage =>
  ({
    role: "assistant",
    content,
    ...(toolCallId && {
      tool_calls: [
        {
          id: toolCallId,
          type: "function",
          function: { name: "exec_command", arguments: "{}" },
        },
      ],
    }),
  }) as ChatMessage;

const toolResult = (content: string, toolCallId: string): ChatMessage =>
  ({ role: "tool", content, tool_call_id: toolCallId }) as ChatMessage;

// ---------------------------------------------------------------------------
// Integration tests
// ---------------------------------------------------------------------------

describe("compaction integration", () => {
  test("20-turn tool-heavy conversation: aging reduces token count significantly", async () => {
    const messages: ChatMessage[] = [sys()];

    for (let i = 0; i < 20; i++) {
      messages.push(user(`Question ${i}: ${"detail ".repeat(30)}`));
      messages.push(assistant(`Analyzing question ${i}...`, `tc_${i}`));
      messages.push(toolResult("x".repeat(4000), `tc_${i}`));
      messages.push(
        assistant(`Result for question ${i}: ${"answer ".repeat(20)}`),
      );
    }
    messages.push(user("Final question"));

    const initialTokens = estimateMessagesTokens(messages);

    // Layer 1: age all tool results (roundStartIndex = all messages)
    const aged = await ageToolResults([...messages], messages.length);
    const afterAging = estimateMessagesTokens(aged);

    // Aging should reduce tokens (tool results truncated from 4000 chars to ~1750)
    expect(afterAging).toBeLessThan(initialTokens);
    // Final message survives
    expect(aged[aged.length - 1].content).toBe("Final question");
    // All tool results should be compressed
    const compressedTools = aged.filter(
      (m) =>
        m.role === "tool" &&
        typeof m.content === "string" &&
        m.content.startsWith("[Compressed]"),
    );
    expect(compressedTools.length).toBe(20);
  });

  test("full pipeline: aging + compaction together", async () => {
    const messages: ChatMessage[] = [sys("System prompt")];

    for (let i = 0; i < 15; i++) {
      messages.push(user(`Q${i}: ${"x".repeat(200)}`));
      messages.push(assistant(`A${i}: ${"y".repeat(200)}`));
    }
    messages.push(user("latest"));

    const softBudget = 8192; // Small budget to force compaction
    const initialTokens = estimateMessagesTokens(messages);

    // Layer 1 (no tool results to age — skip)
    const aged = await ageToolResults([...messages], messages.length);
    // Layer 2
    const compacted = await compactIfNeeded(aged, softBudget);
    const afterCompaction = estimateMessagesTokens(compacted);

    // Should be reduced or unchanged (compaction fired, or skipped if
    // summarisation fails — both are acceptable; no increase is the contract)
    expect(afterCompaction).toBeLessThanOrEqual(initialTokens);
    // Final user message survives
    expect(compacted[compacted.length - 1].content).toBe("latest");
  });

  test("no-op when conversation is short", async () => {
    const messages: ChatMessage[] = [
      sys("System prompt"),
      user("hi"),
      assistant("hello"),
    ];

    const aged = await ageToolResults([...messages], messages.length);
    const compacted = await compactIfNeeded(aged, 32768);

    // Nothing should change
    expect(compacted.length).toBe(messages.length);
    expect(compacted[1].content).toBe("hi");
  });

  test("roundStartIndex boundary: current-round tool results are not aged", async () => {
    const messages: ChatMessage[] = [
      sys("sys"),
      user("old question"),
      assistant("old answer", "old_tc"),
      toolResult("x".repeat(3000), "old_tc"),
      assistant("old result"),
      // --- round start index = 5 (everything before is from previous rounds) ---
      user("new question"),
      assistant("new answer", "new_tc"),
      toolResult("y".repeat(3000), "new_tc"),
    ];

    const roundStartIndex = 5; // Everything before index 5 is from previous rounds
    const result = await ageToolResults([...messages], roundStartIndex);

    // Old tool result (index 3) should be compressed
    expect((result[3].content as string).startsWith("[Compressed]")).toBe(true);
    // New tool result (index 7) should be untouched
    expect(result[7].content).toBe("y".repeat(3000));
  });
});
