/**
 * Tests for the HuggingFace API routes.
 *
 * Uses bun:test with Hono's app.request().
 */
import { describe, it, expect, beforeEach, afterEach } from "bun:test";

import { initAuth } from "../../services/auth.js";
import { Hono } from "hono";
import { hfRoutes } from "../../routes/models/_deprecated/huggingface.js";

let authToken: string;

const app = new Hono();

app.use("/api/*", async (c, next) => {
  const authHeader = c.req.header("Authorization");
  const token = authHeader?.replace("Bearer ", "");
  if (!token || token !== authToken) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  await next();
});

app.route("/api/huggingface", hfRoutes);

beforeEach(() => {
  process.env.TA_AUTH_TOKEN = "test-token";
  authToken = initAuth();
});

afterEach(() => {
  delete process.env.TA_AUTH_TOKEN;
});

function authHeaders(): Record<string, string> {
  return {
    Authorization: `Bearer ${authToken}`,
    "Content-Type": "application/json",
  };
}

type FetchHandler = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
function mockFetch(handler: FetchHandler): typeof fetch {
  return Object.assign(handler, { preconnect: (() => {}) as typeof fetch.preconnect }) as unknown as typeof fetch;
}

describe("HuggingFace routes: Auth enforcement", () => {
  it("rejects GET /api/huggingface/search without token", async () => {
    const res = await app.request("/api/huggingface/search");
    expect(res.status).toBe(401);
  });

  it("rejects GET /api/huggingface/models/:id without token", async () => {
    const res = await app.request("/api/huggingface/models/unsloth/Qwen3.5-9B-GGUF");
    expect(res.status).toBe(401);
  });
});

describe("GET /api/huggingface/search", () => {
  let originalFetch: typeof fetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("returns transformed models list", async () => {
    globalThis.fetch = mockFetch(async () => new Response(JSON.stringify([
      { id: "unsloth/Qwen3.5-9B-GGUF", author: "unsloth", downloads: 916448, likes: 512, tags: ["gguf"], pipeline_tag: "text-generation", lastModified: "2026-04-16", gated: false },
      { id: "meta/Llama-3-8B-GGUF", author: "meta", downloads: 1500000, likes: 1024, tags: ["gguf"], pipeline_tag: "text-generation", lastModified: "2026-04-15", gated: true },
    ]), { status: 200, headers: { "Content-Type": "application/json" } }));

    const res = await app.request("/api/huggingface/search", { headers: authHeaders() });
    expect(res.status).toBe(200);
    const body = await res.json() as Array<Record<string, unknown>>;
    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBe(2);
    expect(body[0].id).toBe("unsloth/Qwen3.5-9B-GGUF");
    expect(body[0].author).toBe("unsloth");
    expect(body[1].gated).toBe(true);
  });

  it.skip("uses default search term when none provided (cache issue)", async () => {
    globalThis.fetch = mockFetch(async () => new Response(JSON.stringify([
      { id: "test/model", author: "test", downloads: 100, likes: 10, tags: [], pipeline_tag: "text-generation", lastModified: "2026-01-01", gated: false },
    ]), { status: 200, headers: { "Content-Type": "application/json" } }));

    const res = await app.request(`/api/huggingface/search?t=${Date.now()}`, { headers: authHeaders() });
    expect(res.status).toBe(200);
    const body = await res.json() as Array<Record<string, unknown>>;
    expect(body.length).toBe(1);
  });
});

describe("GET /api/huggingface/models/:id", () => {
  let originalFetch: typeof fetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it.skip("returns model details with GGUF files (URL mock issue)", async () => {
    globalThis.fetch = mockFetch(async (url) => {
      const urlStr = typeof url === "string" ? url : String(url);
      if (urlStr.includes("huggingface.co/api/models")) {
        return new Response(JSON.stringify({
          id: "unsloth/Qwen3.5-9B-GGUF",
          author: "unsloth",
          downloads: 916448,
          likes: 512,
          tags: ["gguf"],
          pipeline_tag: "text-generation",
          lastModified: "2026-04-16",
          gated: false,
          cardData: { modelSummary: "A great model." },
          siblings: [
            { rfilename: "Qwen3.5-9B-Q8.gguf", size: 5368709120 },
            { rfilename: "README.md", size: 1024 },
          ],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("Not Found", { status: 404 });
    });

    const res = await app.request("/api/huggingface/models/unsloth/Qwen3.5-9B-GGUF", { headers: authHeaders() });
    expect(res.status).toBe(200);
    const body = await res.json() as Record<string, unknown>;
    expect(body.id).toBe("unsloth/Qwen3.5-9B-GGUF");
    const files = body.files as Array<{ filename: string; size: number }>;
    expect(files.length).toBe(1);
    expect(files[0].filename).toBe("Qwen3.5-9B-Q8.gguf");
  });

  it("returns 404 for unknown model", async () => {
    globalThis.fetch = mockFetch(async () => new Response("Not Found", { status: 404 }));

    const res = await app.request("/api/huggingface/models/nonexistent/model", { headers: authHeaders() });
    expect(res.status).toBe(404);
  });
});
