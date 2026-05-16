import { describe, it, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _resetProvidersForTesting, registerProvider } from "../../../services/providers/registry.js";
import { createHostStore } from "../hostStore.js";
import { createHostHealthMonitor } from "../hostHealthMonitor.js";
import type {
  CapabilityProvider,
  ServiceHandle,
  CapabilityClient,
} from "../../providers/types.js";
import type { CapabilityId, BindingRecord } from "../../capabilities/types.js";

let server: ReturnType<typeof Bun.serve>;
let serverUp = true;
beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch() {
      if (!serverUp) return new Response("", { status: 502 });
      return Response.json({ models: [] });
    },
  });
});
afterAll(() => server.stop());

beforeEach(() => {
  _resetProvidersForTesting();
  serverUp = true;
});

function ollamaStub(): CapabilityProvider {
  return {
    id: "ollama", label: "Ollama", defaultPort: 11434,
    offers: ["chat"], meta: {},
    async probe(handle) {
      const r = await fetch(handle.baseUrl).catch(() => null);
      return r?.ok ? { ok: true as const, latencyMs: 1 } : null;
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

describe("hostHealthMonitor", () => {
  it("runs one probe cycle and updates lastProbe", async () => {
    registerProvider(ollamaStub());
    const dir = mkdtempSync(join(tmpdir(), "hm-"));
    try {
      const hosts = createHostStore(join(dir, "hosts.json"));
      hosts.upsert({
        id: "h1", label: "H1", hostname: "localhost", createdAt: "1",
        services: [{ providerId: "ollama", port: server.port ?? 0, enabled: true, auth: null }],
      });
      const monitor = createHostHealthMonitor(hosts);
      await monitor.cycleOnce();
      const updated = hosts.get("h1")!;
      expect(updated.services[0]!.lastProbe?.ok).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("emits onTransition when probe state flips", async () => {
    registerProvider(ollamaStub());
    const dir = mkdtempSync(join(tmpdir(), "hm-"));
    try {
      const hosts = createHostStore(join(dir, "hosts.json"));
      hosts.upsert({
        id: "h1", label: "H1", hostname: "localhost", createdAt: "1",
        services: [{
          providerId: "ollama", port: server.port ?? 0, enabled: true, auth: null,
          lastProbe: { at: "0", ok: true, latencyMs: 1 },
        }],
      });
      const transitions: Array<{ hostId: string; providerId: string; ok: boolean }> = [];
      const monitor = createHostHealthMonitor(hosts, {
        onTransition: (e) => transitions.push(e),
      });
      serverUp = false;
      await monitor.cycleOnce();
      expect(transitions).toHaveLength(1);
      expect(transitions[0]).toEqual({ hostId: "h1", providerId: "ollama", ok: false });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("does not emit when state stays the same", async () => {
    registerProvider(ollamaStub());
    const dir = mkdtempSync(join(tmpdir(), "hm-"));
    try {
      const hosts = createHostStore(join(dir, "hosts.json"));
      hosts.upsert({
        id: "h1", label: "H1", hostname: "localhost", createdAt: "1",
        services: [{
          providerId: "ollama", port: server.port ?? 0, enabled: true, auth: null,
          lastProbe: { at: "0", ok: true, latencyMs: 1 },
        }],
      });
      const transitions: Array<unknown> = [];
      const monitor = createHostHealthMonitor(hosts, {
        onTransition: (e) => transitions.push(e),
      });
      await monitor.cycleOnce();
      expect(transitions).toHaveLength(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("start/stop is idempotent", async () => {
    registerProvider(ollamaStub());
    const dir = mkdtempSync(join(tmpdir(), "hm-"));
    try {
      const hosts = createHostStore(join(dir, "hosts.json"));
      const monitor = createHostHealthMonitor(hosts);
      monitor.start();
      monitor.start(); // should be no-op
      monitor.stop();
      monitor.stop(); // should be no-op
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
