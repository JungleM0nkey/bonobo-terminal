/**
 * Unit tests for researchAgentService.ts — research sub-agent with
 * multi-round tool loop, fallback chain, and timeout handling.
 */
import { describe, it, expect, mock, beforeEach, afterEach } from "bun:test";

// ---------------------------------------------------------------------------
// Module-level mocks
// ---------------------------------------------------------------------------

// Mock executeTool — track calls without actually running tools
const executedTools: Array<{ name: string; args: Record<string, unknown> }> = [];
const mockExecuteTool = mock<(...args: any[]) => Promise<any>>(
  (_convId, toolCall) => {
    executedTools.push({ name: toolCall.name, args: toolCall.arguments });
    if (toolCall.name === "internet_search") {
      return Promise.resolve({
        toolCallId: toolCall.id,
        content: "Title: Example Result\nURL: https://example.com\nSnippet: Some info",
        status: "success",
      });
    }
    if (toolCall.name === "web_scrape") {
      return Promise.resolve({
        toolCallId: toolCall.id,
        content: `Content from ${toolCall.arguments.url}: This is a test page with relevant information.`,
        status: "success",
      });
    }
    return Promise.resolve({
      toolCallId: toolCall.id,
      content: "Unknown tool",
      status: "error",
    });
  },
);
mock.module("./toolExecutor.js", () => ({
  executeTool: mockExecuteTool,
  registerTool: () => {},
}));

// Mock llamaManager
mock.module("./llamaManager.js", () => ({
  llamaManager: { markChunkReceived: () => {} },
}));

// Mock stripThinkingBlock (pass-through)
mock.module("../utils/stripThinking.js", () => ({
  stripThinkingBlock: (s: string) => s,
}));

// Mock networkRegistry
mock.module("../config/networkRegistry.js", () => ({
  MELMBOX_HOST: "192.168.30.50",
}));

// ---------------------------------------------------------------------------
// Mock fetch for Ollama API responses
// ---------------------------------------------------------------------------

type ToolCallResponse = {
  tool_calls: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
  content?: null;
};

type ContentResponse = {
  content: string;
  tool_calls?: undefined;
};

let fetchResponses: Array<ToolCallResponse | ContentResponse | "error" | "unavailable"> = [];
let fetchCallCount = 0;

const originalFetch = globalThis.fetch;

function mockFetch(url: string | URL | Request, init?: RequestInit): Promise<Response> {
  const urlStr = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
  fetchCallCount++;

  // Model availability check
  if (urlStr.includes("/api/show")) {
    const response = fetchResponses[0];
    if (response === "unavailable") {
      return Promise.resolve(new Response("not found", { status: 404 }));
    }
    return Promise.resolve(new Response(JSON.stringify({ name: "test-model" }), { status: 200 }));
  }

  // Chat completions
  if (urlStr.includes("/v1/chat/completions")) {
    const idx = fetchResponses.findIndex((r, i) => i >= 0 && r !== "unavailable");
    const response = fetchResponses.shift();

    if (response === "error" || response === "unavailable") {
      return Promise.resolve(new Response("server error", { status: 500 }));
    }

    if (!response) {
      // Default: return empty content (model done)
      return Promise.resolve(
        new Response(
          JSON.stringify({
            choices: [{ message: { role: "assistant", content: "No findings." }, finish_reason: "stop" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    }

    if ("tool_calls" in response) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            choices: [{
              message: {
                role: "assistant",
                content: response.content ?? null,
                tool_calls: response.tool_calls,
              },
              finish_reason: "tool_calls",
            }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    }

    // Content response (model done)
    return Promise.resolve(
      new Response(
        JSON.stringify({
          choices: [{
            message: { role: "assistant", content: response.content },
            finish_reason: "stop",
          }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
  }

  // Fall through to real fetch for anything else
  return originalFetch(url, init);
}

// ---------------------------------------------------------------------------
// Import after mocks
// ---------------------------------------------------------------------------

// Dynamic import to ensure mocks are in place
let researchAgent: typeof import("./researchAgentService.js")["researchAgent"];

beforeEach(async () => {
  fetchResponses = [];
  fetchCallCount = 0;
  executedTools.length = 0;
  mockExecuteTool.mockClear();
  globalThis.fetch = mockFetch as typeof fetch;
  // Re-import to get fresh module with mocks
  const mod = await import("./researchAgentService.js");
  researchAgent = mod.researchAgent;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("researchAgentService", () => {
  describe("research()", () => {
    it("executes a simple search → scrape → findings loop", async () => {
      fetchResponses = [
        // Round 1: model calls internet_search
        {
          tool_calls: [{
            id: "tc-1",
            type: "function",
            function: { name: "internet_search", arguments: JSON.stringify({ query: "test query" }) },
          }],
        },
        // Round 2: model calls web_scrape
        {
          tool_calls: [{
            id: "tc-2",
            type: "function",
            function: { name: "web_scrape", arguments: JSON.stringify({ url: "https://example.com" }) },
          }],
        },
        // Round 3: model returns findings
        { content: "## Findings\n\nExample.com contains test information. [Source: https://example.com]" },
      ];

      const result = await researchAgent.research("test query", "quick", "conv-1");

      expect(result).not.toBeNull();
      expect(result!.findings).toContain("Findings");
      expect(result!.findings).toContain("example.com");
      expect(result!.rounds).toBe(3);
      expect(result!.toolCallCount).toBe(2);
      expect(executedTools).toHaveLength(2);
      expect(executedTools[0].name).toBe("internet_search");
      expect(executedTools[1].name).toBe("web_scrape");
    });

    it("returns null when model is unavailable", async () => {
      fetchResponses = ["unavailable"];

      const result = await researchAgent.research("test", "quick", "conv-1");
      expect(result).toBeNull();
    });

    it("handles model returning empty response", async () => {
      fetchResponses = [
        // Model returns empty content immediately
        { content: "" },
      ];

      const result = await researchAgent.research("test", "quick", "conv-1");
      expect(result).not.toBeNull();
      // Should get a fallback message
      expect(result!.findings).toContain("no output");
    });

    it("handles malformed tool call arguments", async () => {
      fetchResponses = [
        // Model returns tool call with invalid JSON
        {
          tool_calls: [{
            id: "tc-bad",
            type: "function",
            function: { name: "internet_search", arguments: "not valid json {{{" },
          }],
        },
        // Then returns findings
        { content: "Could not complete research due to errors." },
      ];

      const result = await researchAgent.research("test", "quick", "conv-1");
      expect(result).not.toBeNull();
      expect(executedTools).toHaveLength(0); // No tools should have been executed
    });

    it("respects abort signal", async () => {
      const controller = new AbortController();
      controller.abort(); // Abort immediately

      fetchResponses = [
        {
          tool_calls: [{
            id: "tc-1",
            type: "function",
            function: { name: "internet_search", arguments: JSON.stringify({ query: "test" }) },
          }],
        },
      ];

      const result = await researchAgent.research("test", "quick", "conv-1", undefined, controller.signal);
      // Should complete (possibly with partial results) without hanging
      // The exact behavior depends on timing, but it should not throw
    });

    it("emits progress events via onProgress callback", async () => {
      const progressMessages: string[] = [];
      const onProgress = (status: string) => progressMessages.push(status);

      fetchResponses = [
        {
          tool_calls: [{
            id: "tc-1",
            type: "function",
            function: { name: "internet_search", arguments: JSON.stringify({ query: "test query" }) },
          }],
        },
        { content: "Findings here." },
      ];

      await researchAgent.research("test query", "standard", "conv-1", onProgress);

      expect(progressMessages.length).toBeGreaterThan(0);
      expect(progressMessages[0]).toContain("Research agent");
    });

    it("handles parallel tool calls in a single round", async () => {
      fetchResponses = [
        // Model calls two scrapes in parallel
        {
          tool_calls: [
            {
              id: "tc-1",
              type: "function",
              function: { name: "web_scrape", arguments: JSON.stringify({ url: "https://example.com/a" }) },
            },
            {
              id: "tc-2",
              type: "function",
              function: { name: "web_scrape", arguments: JSON.stringify({ url: "https://example.com/b" }) },
            },
          ],
        },
        { content: "Found info on both pages." },
      ];

      const result = await researchAgent.research("test", "quick", "conv-1");
      expect(result).not.toBeNull();
      expect(result!.toolCallCount).toBe(2);
      expect(executedTools).toHaveLength(2);
    });

    it("hits round limit and extracts partial findings", async () => {
      // 6 rounds of tool calls (MAX_ROUNDS), then forced summary
      const toolCallResponse: ToolCallResponse = {
        tool_calls: [{
          id: "tc-loop",
          type: "function",
          function: { name: "internet_search", arguments: JSON.stringify({ query: "loop" }) },
        }],
      };

      fetchResponses = [
        toolCallResponse, // Round 1
        toolCallResponse, // Round 2
        toolCallResponse, // Round 3
        toolCallResponse, // Round 4
        toolCallResponse, // Round 5
        toolCallResponse, // Round 6
        // Final forced summary (no tools)
        { content: "Partial findings from 6 rounds of searching." },
      ];

      const result = await researchAgent.research("infinite loop test", "deep", "conv-1");
      expect(result).not.toBeNull();
      expect(result!.toolCallCount).toBe(6); // One tool call per round
      expect(result!.findings).toContain("Partial findings");
    });
  });
});
