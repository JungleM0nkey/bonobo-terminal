import { describe, it, expect, beforeEach } from "bun:test";
import { registerProvider, getProvider, listProviders, _resetProvidersForTesting } from "../../../services/providers/registry.js";
import type {
  CapabilityProvider,
  ServiceHandle,
  CapabilityClient,
} from "../../../services/providers/types.js";
import type { CapabilityId, BindingRecord } from "../../../services/capabilities/types.js";

function makeStub(id: string, offers: CapabilityProvider["offers"] = []): CapabilityProvider {
  return {
    id,
    label: id,
    defaultPort: 0,
    offers,
    meta: {},
    async probe() { return null; },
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

describe("provider registry", () => {
  beforeEach(() => _resetProvidersForTesting());

  it("registers and retrieves a provider", () => {
    registerProvider(makeStub("ollama"));
    expect(getProvider("ollama")?.id).toBe("ollama");
  });

  it("throws on duplicate id", () => {
    registerProvider(makeStub("ollama"));
    expect(() => registerProvider(makeStub("ollama"))).toThrow(/already registered/i);
  });

  it("listProviders returns all", () => {
    registerProvider(makeStub("a"));
    registerProvider(makeStub("b"));
    expect(listProviders().map((p) => p.id).sort()).toEqual(["a", "b"]);
  });
});
