import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { ollamaChatClient } from "../../../../../services/providers/ollama/clients/chat.js";
import type { ServiceHandle } from "../../../../../services/providers/types.js";

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/v1/chat/completions" && req.method === "POST") {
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
    hostId: "h", hostname: "localhost", port: server.port, auth: null,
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
  });
});
