import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { recommendBindingsForHost } from "../../../services/onboarding/bindingRecommender.js";
import { _resetProvidersForTesting, registerProvider } from "../../../services/providers/registry.js";
import type { CapabilityProvider } from "../../../services/providers/types.js";
import type { Host } from "../../../services/hosts/types.js";

function makeProvider(id: string, offers: string[]): CapabilityProvider {
  return {
    id,
    label: id,
    defaultPort: 11434,
    offers: offers as CapabilityProvider["offers"],
    meta: {},
    probe: async () => ({ ok: true, latencyMs: 1 }),
    listResources: async () => [],
    client: () => ({}) as never,
  };
}

const HOST_OLLAMA_ONLY: Host = {
  id: "h1",
  label: "Test Host",
  hostname: "localhost",
  createdAt: new Date().toISOString(),
  services: [{ providerId: "ollama", port: 11434, enabled: true, auth: null }],
};

describe("recommendBindingsForHost", () => {
  beforeEach(() => {
    _resetProvidersForTesting();
  });

  afterEach(() => {
    _resetProvidersForTesting();
  });

  it("returns empty when host has no enabled services", async () => {
    const host: Host = { ...HOST_OLLAMA_ONLY, services: [] };
    const result = await recommendBindingsForHost(host, []);
    expect(result).toEqual([]);
  });

  it("suggests embed for a host running ollama when capability is unbound", async () => {
    registerProvider(makeProvider("ollama", ["chat", "embeddings"]));
    const result = await recommendBindingsForHost(HOST_OLLAMA_ONLY, []);
    const embed = result.find((s) => s.capability === "embed");
    expect(embed).toBeDefined();
    expect(embed?.hostId).toBe("h1");
    expect(embed?.providerId).toBe("ollama");
    expect(embed?.currentBinding).toBeUndefined();
  });

  it("marks currentBinding when capability is already bound to another host", async () => {
    registerProvider(makeProvider("ollama", ["embeddings"]));
    const result = await recommendBindingsForHost(HOST_OLLAMA_ONLY, [
      {
        capability: "embed",
        binding: { hostId: "h-other", providerId: "ollama" },
        hostLabel: "melmbox",
      },
    ]);
    const embed = result.find((s) => s.capability === "embed");
    expect(embed?.currentBinding?.hostId).toBe("h-other");
    expect(embed?.currentBinding?.label).toBe("melmbox");
  });

  it("does not suggest a capability the provider cannot offer", async () => {
    registerProvider(makeProvider("ollama", ["chat"])); // no embeddings
    const result = await recommendBindingsForHost(HOST_OLLAMA_ONLY, []);
    expect(result.find((s) => s.capability === "embed")).toBeUndefined();
  });

  it("skips services with enabled=false", async () => {
    registerProvider(makeProvider("ollama", ["embeddings"]));
    const host: Host = {
      ...HOST_OLLAMA_ONLY,
      services: [{ providerId: "ollama", port: 11434, enabled: false, auth: null }],
    };
    const result = await recommendBindingsForHost(host, []);
    expect(result).toEqual([]);
  });

  it("sorts unbound suggestions before bound ones", async () => {
    registerProvider(makeProvider("ollama", ["chat", "embeddings"]));
    const result = await recommendBindingsForHost(HOST_OLLAMA_ONLY, [
      {
        capability: "embed",
        binding: { hostId: "h-other", providerId: "ollama" },
        hostLabel: "melmbox",
      },
    ]);
    // embed has currentBinding; chat-based caps (summarize, summarize.fast, research) are unbound
    const firstBoundIdx = result.findIndex((s) => s.currentBinding);
    const lastUnboundIdx = result.map((s, i) => (s.currentBinding ? -1 : i)).reduce((a, b) => Math.max(a, b), -1);
    if (firstBoundIdx !== -1 && lastUnboundIdx !== -1) {
      expect(lastUnboundIdx).toBeLessThan(firstBoundIdx);
    }
  });

  it("empty services treated as nothing to recommend", async () => {
    const host: Host = { ...HOST_OLLAMA_ONLY, services: [] };
    const result = await recommendBindingsForHost(host, []);
    expect(result).toEqual([]);
  });
});
