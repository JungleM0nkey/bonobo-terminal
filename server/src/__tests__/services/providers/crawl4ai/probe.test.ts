import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { probeCrawl4ai } from "../../../../services/providers/crawl4ai/probe.js";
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
      if (url.pathname === "/health") {
        return Response.json({ status: "ok" });
      }
      return new Response("not found", { status: 404 });
    },
  });
  baseUrl = `http://localhost:${server.port}`;
});
afterAll(() => server.stop());

function handle(): ServiceHandle {
  return {
    hostId: "h",
    hostname: "localhost",
    port: server.port ?? 0,
    auth: null,
    baseUrl,
    getHeaders: () => ({}),
  };
}

describe("crawl4ai probe", () => {
  it("returns ProbeResult when /health responds 200 with status=ok", async () => {
    down = false;
    const ac = new AbortController();
    const result = await probeCrawl4ai(handle(), ac.signal);
    expect(result).not.toBeNull();
    expect(result!.ok).toBe(true);
    expect(result!.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("returns null when /health responds 502", async () => {
    down = true;
    const ac = new AbortController();
    const result = await probeCrawl4ai(handle(), ac.signal);
    expect(result).toBeNull();
  });

  it("respects a pre-aborted signal", async () => {
    down = false;
    const ac = new AbortController();
    ac.abort();
    const result = await probeCrawl4ai(handle(), ac.signal);
    expect(result).toBeNull();
  });
});
