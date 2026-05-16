import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { probeComfyUI } from "../../../../services/providers/comfyui/probe.js";
import type { ServiceHandle } from "../../../../services/providers/types.js";

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;
let down: boolean;
let emptyBody: boolean;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      if (down) return new Response("", { status: 502 });
      const url = new URL(req.url);
      if (url.pathname === "/system_stats") {
        if (emptyBody) {
          return Response.json({});
        }
        return Response.json({
          system: { os: "linux", python_version: "3.11" },
          devices: [{ name: "GPU0", type: "cuda" }],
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
    hostId: "h",
    hostname: "localhost",
    port: server.port ?? 0,
    auth: null,
    baseUrl,
    getHeaders: () => ({}),
  };
}

describe("comfyui probe", () => {
  it("returns ProbeResult when /system_stats responds with system + devices", async () => {
    down = false;
    emptyBody = false;
    const ac = new AbortController();
    const result = await probeComfyUI(handle(), ac.signal);
    expect(result).not.toBeNull();
    expect(result!.ok).toBe(true);
    expect(result!.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("returns null when /system_stats responds 502", async () => {
    down = true;
    emptyBody = false;
    const ac = new AbortController();
    const result = await probeComfyUI(handle(), ac.signal);
    expect(result).toBeNull();
  });

  it("returns null when /system_stats body has neither system nor devices", async () => {
    down = false;
    emptyBody = true;
    const ac = new AbortController();
    const result = await probeComfyUI(handle(), ac.signal);
    expect(result).toBeNull();
  });

  it("respects a pre-aborted signal", async () => {
    down = false;
    emptyBody = false;
    const ac = new AbortController();
    ac.abort();
    const result = await probeComfyUI(handle(), ac.signal);
    expect(result).toBeNull();
  });
});
