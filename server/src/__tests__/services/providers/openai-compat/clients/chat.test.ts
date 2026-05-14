import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { openaiCompatChatClient } from "../../../../../services/providers/openai-compat/clients/chat.js";
import type { ServiceHandle } from "../../../../../services/providers/types.js";

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;
let receivedAuth: string | null = null;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/v1/chat/completions" && req.method === "POST") {
        receivedAuth = req.headers.get("authorization");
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

describe("openai-compat chat client", () => {
  it("forwards Authorization header from handle.getHeaders()", async () => {
    const handle: ServiceHandle = {
      hostId: "h", hostname: "localhost", port: server.port,
      auth: { kind: "bearer", token: "sk-test" },
      baseUrl,
      getHeaders: () => ({ Authorization: "Bearer sk-test" }),
    };
    const client = openaiCompatChatClient(handle, { model: "gpt-4o-mini" });
    const result = await client.chat([{ role: "user", content: "hi" }]);
    expect(result.content).toBe("openai-compat says hi");
    expect(receivedAuth).toBe("Bearer sk-test");
  });
});
