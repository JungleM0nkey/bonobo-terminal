import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { listOllamaResources, detectModelKind } from "../../../../services/providers/ollama/modelTags.js";
import type { ServiceHandle } from "../../../../services/providers/types.js";

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;

const MODELS_BY_NAME: Record<string, unknown> = {
  "qwen3:8b": {
    capabilities: ["completion", "tools"],
    details: { family: "qwen3" },
  },
  "qwen2.5-vl:7b": {
    capabilities: ["completion", "vision"],
    details: { family: "qwen2.5-vl" },
  },
  "pplx-embed:0.6b": {
    capabilities: ["embedding"],
    details: { family: "pplx" },
  },
};

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/api/tags") {
        return Response.json({
          models: Object.keys(MODELS_BY_NAME).map((n) => ({ name: n, size: 100 })),
        });
      }
      if (url.pathname === "/api/show" && req.method === "POST") {
        const body = (await req.json()) as { name: string };
        const m = MODELS_BY_NAME[body.name];
        if (!m) return new Response("not found", { status: 404 });
        return Response.json(m);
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

describe("ollama modelTags", () => {
  it("detectModelKind: 'vision' for capabilities containing 'vision'", async () => {
    const k = await detectModelKind(handle(), "qwen2.5-vl:7b");
    expect(k).toBe("vision");
  });

  it("detectModelKind: 'embed' for capabilities containing 'embedding'", async () => {
    const k = await detectModelKind(handle(), "pplx-embed:0.6b");
    expect(k).toBe("embed");
  });

  it("detectModelKind: 'chat' for plain chat models", async () => {
    const k = await detectModelKind(handle(), "qwen3:8b");
    expect(k).toBe("chat");
  });

  it("detectModelKind: null when /api/show returns 404", async () => {
    const k = await detectModelKind(handle(), "does-not-exist");
    expect(k).toBeNull();
  });

  it("listOllamaResources('vision') returns only vision-capable models", async () => {
    const r = await listOllamaResources(handle(), "vision");
    expect(r.map((x) => x.id)).toEqual(["qwen2.5-vl:7b"]);
  });

  it("listOllamaResources('embed') returns only embedding models", async () => {
    const r = await listOllamaResources(handle(), "embed");
    expect(r.map((x) => x.id)).toEqual(["pplx-embed:0.6b"]);
  });

  it("listOllamaResources('summarize') / 'research' returns chat-capable models", async () => {
    const r1 = await listOllamaResources(handle(), "summarize");
    expect(r1.map((x) => x.id).sort()).toEqual(["qwen3:8b"]);
    const r2 = await listOllamaResources(handle(), "research");
    expect(r2.map((x) => x.id).sort()).toEqual(["qwen3:8b"]);
  });
});
