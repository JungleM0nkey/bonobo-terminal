import { describe, it, expect } from "bun:test";
import {
  CAPABILITIES,
  getCapability,
  assertCapabilityCoverage,
} from "../../../services/capabilities/registry.js";
import {
  registerProvider,
  _resetProvidersForTesting,
} from "../../../services/providers/registry.js";
import type {
  CapabilityProvider,
  ServiceHandle,
  CapabilityClient,
} from "../../../services/providers/types.js";
import type { CapabilityId, BindingRecord } from "../../../services/capabilities/types.js";

function makeStub(id: string, offers: CapabilityProvider["offers"]): CapabilityProvider {
  return {
    id,
    label: id,
    defaultPort: 0,
    offers,
    meta: {},
    async probe() {
      return null;
    },
    async listResources() {
      return [];
    },
    client<C extends CapabilityId>(
      _host: ServiceHandle,
      _capability: C,
      _binding: BindingRecord,
    ): CapabilityClient<C> {
      return {} as CapabilityClient<C>;
    },
  };
}

describe("capability registry", () => {
  it("contains all 10 capabilities", () => {
    const ids = CAPABILITIES.map((c) => c.id).sort();
    expect(ids).toEqual([
      "embed",
      "media-download",
      "research",
      "search-index",
      "summarize",
      "summarize.fast",
      "vector-store",
      "video-gen",
      "vision",
      "web-fetch",
    ]);
  });

  it("each capability has a positive SLO and at least one require", () => {
    for (const cap of CAPABILITIES) {
      expect(cap.slo.probeMs).toBeGreaterThan(0);
      expect(cap.slo.requestMs).toBeGreaterThan(0);
      expect(cap.slo.freshnessMs).toBeGreaterThan(0);
      expect(cap.requires.length).toBeGreaterThan(0);
    }
  });

  it("getCapability returns the def for a known id", () => {
    expect(getCapability("vision")?.id).toBe("vision");
  });

  it("getCapability returns undefined for an unknown id", () => {
    // @ts-expect-error — testing runtime guard
    expect(getCapability("nope")).toBeUndefined();
  });

  it("summarize.fast is marked optional", () => {
    expect(getCapability("summarize.fast")?.optional).toBe(true);
  });

  it("vector-store / search-index / web-fetch / video-gen / media-download are NOT optional", () => {
    for (const id of [
      "vector-store",
      "search-index",
      "web-fetch",
      "video-gen",
      "media-download",
    ] as const) {
      expect(getCapability(id)?.optional).toBeFalsy();
    }
  });
});

describe("assertCapabilityCoverage", () => {
  it("passes when every CapabilityDef.requires is satisfied by some provider", () => {
    _resetProvidersForTesting();
    registerProvider(
      makeStub("p1", [
        "chat",
        "vision-input",
        "embeddings",
        "tool-loop",
        "vector-search",
        "text-search",
        "url-fetch",
        "video-gen",
        "media-download",
      ]),
    );
    expect(() => assertCapabilityCoverage()).not.toThrow();
  });

  it("throws when a required offer is missing from all providers", () => {
    _resetProvidersForTesting();
    // chat covered, vision-input missing → vision capability uncovered
    registerProvider(
      makeStub("p1", [
        "chat",
        "embeddings",
        "tool-loop",
        "vector-search",
        "text-search",
        "url-fetch",
        "video-gen",
        "media-download",
      ]),
    );
    expect(() => assertCapabilityCoverage()).toThrow(/vision/);
  });
});

describe("integration: stub provider covers all capabilities", () => {
  it("registering the stub manually covers all required offers", () => {
    _resetProvidersForTesting();
    registerProvider({
      id: "_phase-a-stub-test",
      label: "Phase A stub",
      defaultPort: 0,
      offers: [
        "chat",
        "vision-input",
        "embeddings",
        "tool-loop",
        "vector-search",
        "text-search",
        "url-fetch",
        "video-gen",
        "media-download",
      ],
      meta: {},
      async probe() {
        return null;
      },
      async listResources() {
        return [];
      },
      client() {
        throw new Error("stub");
      },
    });
    expect(() => assertCapabilityCoverage()).not.toThrow();
  });
});

describe("integration: real providers cover non-optional capabilities", () => {
  it("after registering all 7 providers, assertCapabilityCoverage passes", async () => {
    // Import the provider objects directly. The barrel (providers/index.js)
    // has side-effect register() calls, but ESM caches modules across the
    // test run, so a dynamic import after _resetProvidersForTesting() won't
    // re-execute those side effects. Re-register explicitly here. Providers'
    // own registerProvider() calls are idempotent (PB1-3+), so this is safe.
    _resetProvidersForTesting();
    const { ollamaProvider } = await import("../../../services/providers/ollama/provider.js");
    const { openaiCompatProvider } = await import(
      "../../../services/providers/openai-compat/provider.js"
    );
    const { qdrantProvider } = await import("../../../services/providers/qdrant/provider.js");
    const { meilisearchProvider } = await import(
      "../../../services/providers/meilisearch/provider.js"
    );
    const { crawl4aiProvider } = await import("../../../services/providers/crawl4ai/provider.js");
    const { comfyuiProvider } = await import("../../../services/providers/comfyui/provider.js");
    const { metubeProvider } = await import("../../../services/providers/metube/provider.js");
    registerProvider(ollamaProvider);
    registerProvider(openaiCompatProvider);
    registerProvider(qdrantProvider);
    registerProvider(meilisearchProvider);
    registerProvider(crawl4aiProvider);
    registerProvider(comfyuiProvider);
    registerProvider(metubeProvider);
    expect(() => assertCapabilityCoverage()).not.toThrow();
  });
});
