import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { openaiCompatChatClient } from "../../../../../services/providers/openai-compat/clients/chat.js";
import type { ServiceHandle } from "../../../../../services/providers/types.js";

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;
let receivedAuth: string | null = null;
let nextResponse: unknown = null;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/v1/chat/completions" && req.method === "POST") {
        receivedAuth = req.headers.get("authorization");
        if (nextResponse !== null) {
          const body = nextResponse;
          nextResponse = null;
          return Response.json(body);
        }
        return Response.json({
          choices: [{ message: { content: "openai-compat says hi" }, finish_reason: "stop" }],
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
    hostId: "h", hostname: "localhost", port: server.port ?? 0,
    auth: { kind: "bearer", token: "sk-test" },
    baseUrl,
    getHeaders: () => ({ Authorization: "Bearer sk-test" }),
  };
}

describe("openai-compat chat client", () => {
  it("forwards Authorization header from handle.getHeaders()", async () => {
    const client = openaiCompatChatClient(handle(), { model: "gpt-4o-mini" });
    const result = await client.chat([{ role: "user", content: "hi" }]);
    expect(result.content).toBe("openai-compat says hi");
    expect(receivedAuth).toBe("Bearer sk-test");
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
                id: "call_xyz",
                type: "function",
                function: {
                  name: "web_scrape",
                  arguments: '{"url":"https://example.com"}',
                },
              },
            ],
          },
          finish_reason: "tool_calls",
        },
      ],
    };
    const client = openaiCompatChatClient(handle(), { model: "gpt-4o-mini" });
    const result = await client.chat([{ role: "user", content: "scrape example.com" }]);
    expect(result.finishReason).toBe("tool_calls");
    expect(result.content).toBe("");
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls?.[0]?.function.name).toBe("web_scrape");
    expect(result.toolCalls?.[0]?.function.arguments).toBe('{"url":"https://example.com"}');
    expect(result.toolCalls?.[0]?.id).toBe("call_xyz");
    expect(result.toolCalls?.[0]?.type).toBe("function");
  });
});
