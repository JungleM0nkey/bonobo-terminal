import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { providerFetch, ProviderRequestError } from "../../../../services/providers/_shared/fetchUtil.js";
import type { ServiceHandle } from "../../../../services/providers/types.js";

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/ok") {
        return new Response(JSON.stringify({ hello: req.headers.get("x-token") ?? "no-token" }), {
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.pathname === "/slow") {
        await new Promise((r) => setTimeout(r, 5000));
        return new Response("late");
      }
      if (url.pathname === "/500") {
        return new Response("boom", { status: 500 });
      }
      return new Response("not found", { status: 404 });
    },
  });
  baseUrl = `http://localhost:${server.port}`;
});
afterAll(() => server.stop());

function handle(extraHeaders: Record<string, string> = {}): ServiceHandle {
  return {
    hostId: "h", hostname: "localhost", port: server.port ?? 0, auth: null,
    baseUrl,
    getHeaders: () => extraHeaders,
  };
}

describe("providerFetch", () => {
  it("returns the parsed JSON body on success", async () => {
    const result = await providerFetch<{ hello: string }>(handle({ "x-token": "abc" }), "/ok", { method: "GET" }, { timeoutMs: 2000 });
    expect(result.hello).toBe("abc");
  });

  it("injects headers from handle.getHeaders() lazily on each call", async () => {
    let token = "first";
    const h: ServiceHandle = {
      hostId: "h", hostname: "localhost", port: server.port ?? 0, auth: null,
      baseUrl,
      getHeaders: () => ({ "x-token": token }),
    };
    const r1 = await providerFetch<{ hello: string }>(h, "/ok", { method: "GET" }, { timeoutMs: 2000 });
    expect(r1.hello).toBe("first");
    token = "rotated";
    const r2 = await providerFetch<{ hello: string }>(h, "/ok", { method: "GET" }, { timeoutMs: 2000 });
    expect(r2.hello).toBe("rotated");
  });

  it("throws ProviderRequestError with status on non-2xx", async () => {
    let caught: ProviderRequestError | null = null;
    try {
      await providerFetch(handle(), "/500", { method: "GET" }, { timeoutMs: 2000 });
    } catch (err) {
      if (err instanceof ProviderRequestError) caught = err;
    }
    expect(caught).not.toBeNull();
    expect(caught!.status).toBe(500);
    expect(caught!.message).toContain("500");
  });

  it("aborts on timeout", async () => {
    let caught: Error | null = null;
    try {
      await providerFetch(handle(), "/slow", { method: "GET" }, { timeoutMs: 50 });
    } catch (err) {
      if (err instanceof Error) caught = err;
    }
    expect(caught).not.toBeNull();
    expect(caught!.message).toMatch(/timeout|abort/i);
  });

  it("forwards a caller-provided AbortSignal", async () => {
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 30);
    let caught: Error | null = null;
    try {
      await providerFetch(handle(), "/slow", { method: "GET", signal: ac.signal }, { timeoutMs: 5000 });
    } catch (err) {
      if (err instanceof Error) caught = err;
    }
    expect(caught).not.toBeNull();
  });
});
