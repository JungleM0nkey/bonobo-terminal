import { describe, it, expect } from "bun:test";
import {
  estimateTokens,
  estimateMessagesTokens,
  truncateContent,
  trimMessages,
  isCodeRelated,
  computePromptBudget,
} from "../../../services/chat/context/index.js";
import type { ChatMessage } from "../../../types/index.js";

describe("estimateTokens", () => {
  it("returns 0 for empty string", () => {
    expect(estimateTokens("")).toBe(0);
  });

  it("estimates roughly 1 token per 3.5 chars", () => {
    const text = "a".repeat(35);
    expect(estimateTokens(text)).toBe(10);
  });

  it("rounds up", () => {
    expect(estimateTokens("hi")).toBe(1);
  });
});

describe("estimateMessagesTokens", () => {
  it("returns 0 for empty array", () => {
    expect(estimateMessagesTokens([])).toBe(0);
  });

  it("includes role overhead per message", () => {
    const msgs: ChatMessage[] = [{ role: "user", content: "" }];
    expect(estimateMessagesTokens(msgs)).toBe(4);
  });

  it("counts string content tokens", () => {
    const msgs: ChatMessage[] = [
      { role: "system", content: "a".repeat(350) },
    ];
    const tokens = estimateMessagesTokens(msgs);
    expect(tokens).toBeGreaterThanOrEqual(100);
    expect(tokens).toBeLessThan(120);
  });

  it("handles null content", () => {
    const msgs: ChatMessage[] = [{ role: "assistant", content: null }];
    expect(estimateMessagesTokens(msgs)).toBe(4);
  });
});

describe("truncateContent", () => {
  it("returns content unchanged if under limit", () => {
    expect(truncateContent("short", 100)).toBe("short");
  });

  it("truncates content over limit with omission notice", () => {
    const long = "line1\nline2\nline3\nline4\nline5";
    const result = truncateContent(long, 10);
    expect(result).toContain("[...");
    expect(result).toContain("omitted");
  });

  it("uses default limit of 8000 chars", () => {
    const exact = "x".repeat(8000);
    expect(truncateContent(exact)).toBe(exact);

    const over = "x".repeat(8001);
    expect(truncateContent(over)).toContain("[...");
    expect(truncateContent(over)).toContain("omitted");
  });

  it("shows head and tail lines with skipped count", () => {
    // Build content with distinct lines that exceeds the limit
    const content = Array.from({ length: 20 }, (_, i) => `line${i + 1}`).join("\n");
    const result = truncateContent(content, 40);
    // Should contain head lines, the omission separator, and tail lines
    expect(result).toContain("[...");
    expect(result).toContain("lines");
    expect(result).toContain("omitted");
  });
});

describe("computePromptBudget", () => {
  it("computes context - completion - overhead", () => {
    expect(computePromptBudget(8192, 2048)).toBe(8192 - 2048 - 200);
  });

  it("has minimum floor of 1024", () => {
    expect(computePromptBudget(1000, 500)).toBe(1024);
  });

  it("works with large context windows", () => {
    expect(computePromptBudget(32768, 4096)).toBe(32768 - 4096 - 200);
  });

  it("uses a generous fallback when contextSize is 0 (remote preset unknown)", () => {
    // Regression: contextSize=0 used to clamp to 1024, which made smart-trim
    // drop the model's own previous assistant turn between turns, leaving
    // short follow-ups like "1" unresolvable.
    expect(computePromptBudget(0, 2048)).toBe(32_768 - 2048 - 200);
  });

  it("treats negative contextSize the same as unknown", () => {
    expect(computePromptBudget(-1, 2048)).toBe(32_768 - 2048 - 200);
  });
});

describe("trimMessages", () => {
  const systemMsg: ChatMessage = {
    role: "system",
    content: "System prompt " + "x".repeat(1000),
  };

  it("returns messages unchanged when under budget", () => {
    const msgs: ChatMessage[] = [
      { role: "system", content: "Short" },
      { role: "user", content: "Hello" },
    ];
    const result = trimMessages(msgs, 10000);
    expect(result).toEqual(msgs);
  });

  it("returns empty array unchanged", () => {
    expect(trimMessages([], 1000)).toEqual([]);
  });

  it("trims old history first, keeps system + current turn", () => {
    const oldHistory: ChatMessage[] = Array.from({ length: 20 }, (_, i) => ({
      role: "user" as const,
      content: `Old message ${i} ${"x".repeat(200)}`,
    }));
    const msgs: ChatMessage[] = [
      systemMsg,
      ...oldHistory,
      { role: "user", content: "Current question" },
    ];

    const result = trimMessages(msgs, 1500);
    expect(result[0]).toBe(systemMsg);
    expect(result[result.length - 1].content).toBe("Current question");
    expect(result.length).toBeLessThan(msgs.length);
  });

  it("preserves assistant+tool pairs atomically (no orphans)", () => {
    const msgs: ChatMessage[] = [
      { role: "system", content: "Short system" },
      { role: "user", content: "Old question" },
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "tc1",
            type: "function" as const,
            function: { name: "test", arguments: "{}" },
          },
        ],
      },
      { role: "tool", content: "x".repeat(500), tool_call_id: "tc1" },
      { role: "user", content: "Current question" },
    ];

    const result = trimMessages(msgs, 300);
    // Check that no tool message exists without its assistant parent
    for (let i = 0; i < result.length; i++) {
      if (result[i].role === "tool") {
        // The previous message must be either assistant or another tool
        expect(i).toBeGreaterThan(0);
        const prev = result[i - 1];
        expect(
          prev.role === "assistant" || prev.role === "tool"
        ).toBe(true);
      }
    }
  });

  it("truncates large tool results when history is already trimmed", () => {
    const msgs: ChatMessage[] = [
      { role: "system", content: "Short" },
      { role: "user", content: "Do something" },
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "tc1",
            type: "function" as const,
            function: { name: "test", arguments: "{}" },
          },
        ],
      },
      {
        role: "tool",
        content: "x".repeat(20000),
        tool_call_id: "tc1",
      },
    ];

    const result = trimMessages(msgs, 2000);
    const toolMsg = result.find((m) => m.role === "tool");
    expect(toolMsg).toBeDefined();
    expect((toolMsg!.content as string).length).toBeLessThan(20000);
  });

  it("keeps system message always", () => {
    const msgs: ChatMessage[] = [
      systemMsg,
      { role: "user", content: "x".repeat(5000) },
    ];
    const result = trimMessages(msgs, 500);
    expect(result[0].role).toBe("system");
  });
});

describe("isCodeRelated", () => {
  it("returns true for code-related messages", () => {
    expect(isCodeRelated("where is the function definition?")).toBe(true);
    expect(isCodeRelated("show me the file")).toBe(true);
    expect(isCodeRelated("fix this bug")).toBe(true);
    expect(isCodeRelated("refactor the class")).toBe(true);
    expect(isCodeRelated("what does this error mean?")).toBe(true);
    expect(isCodeRelated("implement a new endpoint")).toBe(true);
    expect(isCodeRelated("debug the module")).toBe(true);
  });

  it("returns false for non-code messages", () => {
    expect(isCodeRelated("hello how are you")).toBe(false);
    expect(isCodeRelated("what is the weather like")).toBe(false);
    expect(isCodeRelated("tell me a joke")).toBe(false);
    expect(isCodeRelated("what time is it")).toBe(false);
  });

  it("uses word boundaries — does not match substrings", () => {
    // These words contain code-keywords as substrings but aren't code-related
    expect(isCodeRelated("I protest this decision")).toBe(false);
    expect(isCodeRelated("the latest news")).toBe(false);
    expect(isCodeRelated("manifest destiny")).toBe(false);
    expect(isCodeRelated("a contest entry")).toBe(false);
  });
});
