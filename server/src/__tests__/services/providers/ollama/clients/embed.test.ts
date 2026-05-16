import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { ollamaEmbedClient } from "../../../../../services/providers/ollama/clients/embed.js";
import type { ServiceHandle } from "../../../../../services/providers/types.js";

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/v1/embeddings" && req.method === "POST") {
        const body = (await req.json()) as { model: string; input: string };
        return Response.json({
          data: [{ embedding: [0.1, 0.2, 0.3, 0.4], index: 0 }],
          model: body.model,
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

describe("ollama embed client", () => {
  it("returns Float32Array vector + dim", async () => {
    const client = ollamaEmbedClient(handle(), { model: "pplx-embed:0.6b" });
    const result = await client.embed("hello world");
    expect(result.dim).toBe(4);
    expect(result.vector.length).toBe(4);
    expect(result.vector[0]).toBeCloseTo(0.1, 5);
    expect(result.vector[1]).toBeCloseTo(0.2, 5);
    expect(result.vector[2]).toBeCloseTo(0.3, 5);
    expect(result.vector[3]).toBeCloseTo(0.4, 5);
  });
});
