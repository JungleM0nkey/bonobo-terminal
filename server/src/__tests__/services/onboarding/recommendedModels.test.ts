import { describe, it, expect, beforeAll } from "bun:test";
import {
  loadRecommendedModels,
  lookupRecommendation,
  assertNoRecommendedModelDrift,
} from "../../../services/onboarding/recommendedModels.js";
import {
  getProvider,
  registerProvider,
} from "../../../services/providers/registry.js";
import "../../../services/providers/index.js"; // side-effect: registers default providers

describe("recommendedModels", () => {
  // Guard against test-isolation pollution: other suites call
  // _resetProvidersForTesting() which empties the global registry. The
  // drift assertion below needs the standard providers (ollama, openai-compat,
  // …) in place. If the registry was emptied by a sibling suite, re-import
  // each provider module so its side-effect registration fires again. The
  // side-effect import above is also a hint to module loaders not to elide it.
  beforeAll(async () => {
    if (!getProvider("ollama")) {
      // Re-trigger side-effect imports by dynamic import (module cache means
      // the actual evaluation already ran, but if the registry was cleared
      // we need to re-register manually).
      const { listProviders: _ } = await import("../../../services/providers/registry.js");
      // Manually re-register the standard providers if registry is empty.
      const modules = await Promise.all([
        import("../../../services/providers/ollama/provider.js"),
        import("../../../services/providers/openai-compat/provider.js"),
        import("../../../services/providers/qdrant/provider.js"),
        import("../../../services/providers/meilisearch/provider.js"),
        import("../../../services/providers/crawl4ai/provider.js"),
        import("../../../services/providers/comfyui/provider.js"),
        import("../../../services/providers/metube/provider.js"),
      ]);
      for (const mod of modules) {
        const exported = Object.values(mod as Record<string, unknown>).find(
          (v): v is { id: string; offers: unknown[]; defaultPort: number } =>
            typeof v === "object" && v !== null && "id" in v && "offers" in v && "defaultPort" in v,
        );
        if (exported && !getProvider(exported.id)) {
          try {
            registerProvider(exported as never);
          } catch {
            // already registered — ignore
          }
        }
      }
    }
  });

  it("loads the json file", () => {
    const table = loadRecommendedModels();
    expect(typeof table).toBe("object");
  });

  it("lookupRecommendation returns null for unknown pair", () => {
    expect(lookupRecommendation("nonexistent.fake")).toBeNull();
  });

  it("lookupRecommendation returns null for explicit null entries", () => {
    // vision.openai-compat is declared as null in the seed file
    expect(lookupRecommendation("vision.openai-compat")).toBeNull();
  });

  it("returns recommendation for known pair", () => {
    const rec = lookupRecommendation("embed.ollama");
    expect(rec).not.toBeNull();
    expect(rec?.repoId).toMatch(/pplx-embed/);
    expect(rec?.rationale).toBeTruthy();
  });

  it("assertNoRecommendedModelDrift passes for valid file", () => {
    expect(() => assertNoRecommendedModelDrift()).not.toThrow();
  });
});
