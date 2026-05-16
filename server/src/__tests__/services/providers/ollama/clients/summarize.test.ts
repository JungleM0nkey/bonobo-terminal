import { describe, it, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { ollamaSummarizeClient } from "../../../../../services/providers/ollama/clients/summarize.js";
import type { ServiceHandle } from "../../../../../services/providers/types.js";

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;
let lastRequest: { model?: string; messages?: Array<{ role: string; content: string }>; max_tokens?: number } | null = null;
let responseContent = "this is a summary";

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/v1/chat/completions" && req.method === "POST") {
        lastRequest = (await req.json()) as typeof lastRequest;
        return Response.json({
          choices: [{ message: { content: responseContent }, finish_reason: "stop" }],
        });
      }
      return new Response("not found", { status: 404 });
    },
  });
  baseUrl = `http://localhost:${server.port}`;
});
afterAll(() => server.stop());

beforeEach(() => {
  lastRequest = null;
  responseContent = "this is a summary";
});

function handle(): ServiceHandle {
  return {
    hostId: "h", hostname: "localhost", port: server.port ?? 0, auth: null,
    baseUrl,
    getHeaders: () => ({}),
  };
}

describe("ollama summarize client", () => {
  it("sends messages verbatim and returns the assistant content", async () => {
    const client = ollamaSummarizeClient(handle(), { model: "qwen3:8b" });
    const result = await client.summarize([
      { role: "user", content: "long content here..." },
    ]);
    expect(result).toBe("this is a summary");
    expect(lastRequest?.model).toBe("qwen3:8b");
    expect(lastRequest?.messages?.[0]).toEqual({ role: "user", content: "long content here..." });
  });

  it("forwards maxTokens / temperature options", async () => {
    const client = ollamaSummarizeClient(handle(), { model: "qwen3:8b" });
    await client.summarize([{ role: "user", content: "x" }], { maxTokens: 256, temperature: 0.1 });
    expect(lastRequest?.max_tokens).toBe(256);
  });

  it("returns empty string when the assistant message is missing", async () => {
    responseContent = "";
    const client = ollamaSummarizeClient(handle(), { model: "qwen3:8b" });
    const result = await client.summarize([{ role: "user", content: "x" }]);
    expect(result).toBe("");
  });
});
