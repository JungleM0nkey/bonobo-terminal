import { describe, test, expect } from "bun:test";
import type { ChatMessage } from "../../../types/index.js";
import { ageToolResults } from "../../../services/chat/context/toolResultAger.js";

const sys = { role: "system", content: "system prompt" } as ChatMessage;
const user = (text: string) => ({ role: "user", content: text }) as ChatMessage;
const assistant = (text: string) =>
  ({ role: "assistant", content: text }) as ChatMessage;
const tool = (content: string, id = "tc1") =>
  ({ role: "tool", content, tool_call_id: id }) as ChatMessage;
const longContent = "x".repeat(2000);

describe("ageToolResults", () => {
  test("compresses stale tool result before roundStartIndex", async () => {
    const msgs = [
      sys,
      user("hi"),
      assistant("calling tool"),
      tool(longContent),
      assistant("got it"),
      user("next"),
    ];
    const result = await ageToolResults(msgs, msgs.length);
    const toolContent = result[3].content as string;
    expect(toolContent.startsWith("[Compressed]")).toBe(true);
    expect(toolContent.length).toBeLessThan(longContent.length);
  });

  test("does NOT compress tool result at/after roundStartIndex", async () => {
    const msgs = [
      sys,
      user("hi"),
      assistant("calling tool"),
      tool(longContent),
      assistant("got it"),
    ];
    const result = await ageToolResults(msgs, 3);
    expect(result[3].content).toBe(longContent);
  });

  test("skips already compressed results", async () => {
    const msgs = [
      sys,
      user("hi"),
      assistant("call"),
      tool("[Compressed] summary"),
      assistant("ok"),
    ];
    const result = await ageToolResults(msgs, msgs.length);
    expect(result[3].content).toBe("[Compressed] summary");
  });

  test("skips short results under 1750 chars", async () => {
    const shortContent = "short output";
    const msgs = [
      sys,
      user("hi"),
      assistant("call"),
      tool(shortContent),
      assistant("ok"),
    ];
    const result = await ageToolResults(msgs, msgs.length);
    expect(result[3].content).toBe(shortContent);
  });

  test("preserves message count and order", async () => {
    const msgs = [
      sys,
      user("hi"),
      assistant("call"),
      tool(longContent),
      assistant("ok"),
    ];
    const result = await ageToolResults(msgs, msgs.length);
    expect(result.length).toBe(msgs.length);
    expect(result[0].role).toBe("system");
    expect(result[4].role).toBe("assistant");
  });

  test("returns unchanged when no assistant messages before roundStartIndex", async () => {
    const msgs = [sys, user("hi"), tool(longContent)];
    const result = await ageToolResults(msgs, msgs.length);
    expect(result[2].content).toBe(longContent);
  });

  test("uses truncation directly (no summarizer calls)", async () => {
    const msgs = [
      sys,
      user("hi"),
      assistant("call"),
      tool(longContent),
      assistant("ok"),
    ];
    const result = await ageToolResults(msgs, msgs.length);
    const content = result[3].content as string;
    expect(content.startsWith("[Compressed]")).toBe(true);
    expect(content.length).toBeLessThan(longContent.length);
  });

  test("compression is synchronous (no network calls)", async () => {
    const msgs = [
      sys,
      user("hi"),
      assistant("call"),
      tool(longContent),
      assistant("ok"),
    ];
    const start = Date.now();
    await ageToolResults(msgs, msgs.length);
    const elapsed = Date.now() - start;
    // Truncation should be <10ms, not 15-25s like summarizer timeouts
    expect(elapsed).toBeLessThan(100);
  });

  test("compresses multiple stale tool results", async () => {
    const msgs = [
      sys,
      user("hi"),
      assistant("call1"),
      tool(longContent, "tc1"),
      assistant("call2"),
      tool(longContent, "tc2"),
      assistant("done"),
      user("next"),
    ];
    const result = await ageToolResults(msgs, msgs.length);
    expect((result[3].content as string).startsWith("[Compressed]")).toBe(true);
    expect((result[5].content as string).startsWith("[Compressed]")).toBe(true);
  });
});
