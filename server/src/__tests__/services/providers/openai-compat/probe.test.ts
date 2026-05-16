import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { probeOpenAICompat } from "../../../../services/providers/openai-compat/probe.js";
import type { ServiceHandle } from "../../../../services/providers/types.js";

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;
let modelsUp: boolean;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/v1/models" && modelsUp) {
        return Response.json({ data: [{ id: "gpt-4o-mini" }, { id: "claude-sonnet" }] });
      }
      return new Response("", { status: 502 });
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

describe("openai-compat probe", () => {
  it("returns ProbeResult with discovered.models on /v1/models success", async () => {
    modelsUp = true;
    const result = await probeOpenAICompat(handle(), new AbortController().signal);
    expect(result?.ok).toBe(true);
    expect((result!.discovered!.models as string[])).toEqual(["gpt-4o-mini", "claude-sonnet"]);
  });

  it("returns null when /v1/models returns non-2xx", async () => {
    modelsUp = false;
    const result = await probeOpenAICompat(handle(), new AbortController().signal);
    expect(result).toBeNull();
  });
});
