import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { ollamaChatClient } from "../../../../../services/providers/ollama/clients/chat.js";
import type { ServiceHandle } from "../../../../../services/providers/types.js";

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;
let nextResponse: unknown = null;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/v1/chat/completions" && req.method === "POST") {
        if (nextResponse !== null) {
          const body = nextResponse;
          nextResponse = null;
          return Response.json(body);
        }
        return Response.json({
          choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
        });
      }
      return new Response("not found", { status: 404 });
    },
  });
  baseUrl = `http://localhost:${server.port}`;
});
afterAll(() => server.stop());

function handle(): ServiceHandle {
  return {
    hostId: "h", hostname: "localhost", port: server.port ?? 0, auth: null,
    baseUrl,
    getHeaders: () => ({}),
  };
}

describe("ollama chat client", () => {
  it("returns ChatResult with content + finishReason", async () => {
    const client = ollamaChatClient(handle(), { model: "qwen3:8b" });
    const result = await client.chat([{ role: "user", content: "hi" }]);
    expect(result.content).toBe("ok");
    expect(result.finishReason).toBe("stop");
    expect(result.toolCalls).toBeUndefined();
  });

  it("passes structured tool_calls through to ChatResult.toolCalls", async () => {
    nextResponse = {
      choices: [
        {
          message: {
            content: null,
            tool_calls: [
              {
                id: "call_abc",
                type: "function",
                function: {
                  name: "internet_search",
                  arguments: '{"query":"widgets"}',
                },
              },
            ],
          },
          finish_reason: "tool_calls",
        },
      ],
    };
    const client = ollamaChatClient(handle(), { model: "qwen3:8b" });
    const result = await client.chat([{ role: "user", content: "search widgets" }]);
    expect(result.finishReason).toBe("tool_calls");
    expect(result.content).toBe("");
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls?.[0]).toEqual({
      id: "call_abc",
      type: "function",
      function: { name: "internet_search", arguments: '{"query":"widgets"}' },
    });
  });

  it("omits toolCalls when upstream tool_calls is missing or empty", async () => {
    nextResponse = {
      choices: [
        {
          message: { content: "just prose", tool_calls: [] },
          finish_reason: "stop",
        },
      ],
    };
    const client = ollamaChatClient(handle(), { model: "qwen3:8b" });
    const result = await client.chat([{ role: "user", content: "hi" }]);
    expect(result.toolCalls).toBeUndefined();
    expect(result.content).toBe("just prose");
  });
});
