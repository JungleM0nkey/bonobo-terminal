import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { probeOllama } from "../../../../services/providers/ollama/probe.js";
import type { ServiceHandle } from "../../../../services/providers/types.js";

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;
let down: boolean;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      if (down) return new Response("", { status: 502 });
      const url = new URL(req.url);
      if (url.pathname === "/api/tags") {
        return Response.json({
          models: [
            { name: "qwen3:8b", size: 8000000000 },
            { name: "qwen2.5-vl:7b", size: 7000000000 },
            { name: "pplx-embed:0.6b", size: 600000000 },
          ],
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

describe("ollama probe", () => {
  it("returns ProbeResult with discovered.models on success", async () => {
    down = false;
    const ac = new AbortController();
    const result = await probeOllama(handle(), ac.signal);
    expect(result).not.toBeNull();
    expect(result!.ok).toBe(true);
    expect(result!.latencyMs).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(result!.discovered?.models)).toBe(true);
    expect((result!.discovered!.models as Array<{ name: string }>).map((m) => m.name))
      .toEqual(["qwen3:8b", "qwen2.5-vl:7b", "pplx-embed:0.6b"]);
  });

  it("returns null when the host is unreachable", async () => {
    down = true;
    const ac = new AbortController();
    const result = await probeOllama(handle(), ac.signal);
    expect(result).toBeNull();
  });

  it("respects the abort signal", async () => {
    down = false;
    const ac = new AbortController();
    ac.abort();
    const result = await probeOllama(handle(), ac.signal);
    expect(result).toBeNull();
  });
});
