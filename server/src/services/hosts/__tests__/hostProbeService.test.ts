import { describe, it, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { _resetProvidersForTesting, registerProvider } from "../../../services/providers/registry.js";
import { probeHost } from "../hostProbeService.js";
import type { Host } from "../types.js";
import type {
  CapabilityProvider,
  ServiceHandle,
  CapabilityClient,
} from "../../providers/types.js";
import type { CapabilityId, BindingRecord } from "../../capabilities/types.js";

let server: ReturnType<typeof Bun.serve>;
beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/api/tags") return Response.json({ models: [{ name: "x" }] });
      return new Response("not found", { status: 404 });
    },
  });
});
afterAll(() => server.stop());

beforeEach(() => _resetProvidersForTesting());

function ollamaStub(): CapabilityProvider {
  return {
    id: "ollama", label: "Ollama", defaultPort: 11434,
    offers: ["chat"], meta: {},
    async probe(handle) {
      const r = await fetch(`${handle.baseUrl}/api/tags`).catch(() => null);
      return r?.ok ? { ok: true as const, latencyMs: 1, discovered: { models: [] } } : null;
    },
    async listResources() { return []; },
    client<C extends CapabilityId>(
      _host: ServiceHandle,
      _capability: C,
      _binding: BindingRecord,
    ): CapabilityClient<C> {
      return {} as CapabilityClient<C>;
    },
  };
}

function makeHost(services: Array<{ providerId: string; port: number }>): Host {
  return {
    id: "h1", label: "H1", hostname: "localhost", createdAt: "1",
    services: services.map((s) => ({ ...s, enabled: true, auth: null })),
  };
}

describe("probeHost", () => {
  it("probes a single reachable service and returns ok", async () => {
    registerProvider(ollamaStub());
    const host = makeHost([{ providerId: "ollama", port: server.port ?? 0 }]);
    const results = await probeHost(host, new AbortController().signal);
    expect(results).toHaveLength(1);
    expect(results[0]!.providerId).toBe("ollama");
    expect(results[0]!.result?.ok).toBe(true);
  });

  it("returns null for an unreachable service alongside reachable ones", async () => {
    registerProvider(ollamaStub());
    const host = makeHost([
      { providerId: "ollama", port: server.port ?? 0 },
      { providerId: "ollama", port: 1 }, // unreachable
    ]);
    const results = await probeHost(host, new AbortController().signal);
    expect(results).toHaveLength(2);
    expect(results.find((r) => r.port === server.port)!.result?.ok).toBe(true);
    expect(results.find((r) => r.port === 1)!.result).toBeNull();
  });

  it("returns null results when signal is pre-aborted", async () => {
    registerProvider(ollamaStub());
    const host = makeHost([{ providerId: "ollama", port: server.port ?? 0 }]);
    const ac = new AbortController();
    ac.abort();
    const results = await probeHost(host, ac.signal);
    expect(results[0]!.result).toBeNull();
  });

  it("skips services whose provider isn't registered", async () => {
    // no providers registered
    const host = makeHost([{ providerId: "unregistered", port: 1 }]);
    const results = await probeHost(host, new AbortController().signal);
    expect(results[0]!.result).toBeNull();
    expect(results[0]!.error).toMatch(/not registered/i);
  });
});
