// server/src/__tests__/services/onboarding/modelGapDetector.test.ts
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import {
  detectModelGaps,
  type GapDetectorDeps,
} from "../../../services/onboarding/modelGapDetector.js";
import type { Host } from "../../../services/hosts/types.js";
import type { BindingDescription } from "../../../services/capabilities/types.js";

const HOST: Host = {
  id: "h1",
  label: "Test Host",
  hostname: "localhost",
  createdAt: new Date().toISOString(),
  services: [{ providerId: "ollama", port: 11434, enabled: true, auth: null }],
};

function bindings(...descs: Partial<BindingDescription>[]): BindingDescription[] {
  return descs.map(
    (d) =>
      ({
        capability: "embed",
        bound: true,
        hostId: "h1",
        providerId: "ollama",
        status: "online",
        ...d,
      }) as BindingDescription,
  );
}

describe("detectModelGaps", () => {
  it("returns ok when Ollama serves a matching embedding model", async () => {
    const deps: GapDetectorDeps = {
      listOllamaTags: async () => ["argus-ai/pplx-embed-v1:q8_0", "qwen3:8b"],
      hasLocalPreset: () => true,
    };
    const result = await detectModelGaps(
      [HOST],
      bindings({ capability: "embed" }),
      deps,
    );
    const embed = result.find((g) => g.capability === "embed");
    expect(embed?.status).toBe("ok");
  });

  it("returns missing-model when Ollama has no embedding tag", async () => {
    const deps: GapDetectorDeps = {
      listOllamaTags: async () => ["qwen3:8b"],
      hasLocalPreset: () => true,
    };
    const result = await detectModelGaps(
      [HOST],
      bindings({ capability: "embed" }),
      deps,
    );
    const embed = result.find((g) => g.capability === "embed");
    expect(embed?.status).toBe("missing-model");
    expect(embed?.recommended?.repoId).toMatch(/pplx-embed/);
  });

  it("returns model-unreachable when Ollama tags call throws", async () => {
    const deps: GapDetectorDeps = {
      listOllamaTags: async () => {
        throw new Error("ECONNREFUSED");
      },
      hasLocalPreset: () => true,
    };
    const result = await detectModelGaps(
      [HOST],
      bindings({ capability: "embed" }),
      deps,
    );
    expect(result[0].status).toBe("model-unreachable");
    expect(result[0].recommended).toBeUndefined();
  });

  it("returns ok for vector-store providers (no model concept)", async () => {
    const deps: GapDetectorDeps = {
      listOllamaTags: async () => [],
      hasLocalPreset: () => true,
    };
    const result = await detectModelGaps(
      [HOST],
      bindings({ capability: "vector-store", providerId: "qdrant" }),
      deps,
    );
    expect(result[0].status).toBe("ok");
  });

  it("filters to a single host when hostId provided", async () => {
    const deps: GapDetectorDeps = {
      listOllamaTags: async () => ["argus-ai/pplx-embed-v1:q8_0"],
      hasLocalPreset: () => true,
    };
    const result = await detectModelGaps(
      [HOST, { ...HOST, id: "h2" }],
      [
        ...bindings({ capability: "embed", hostId: "h1" }),
        ...bindings({ capability: "embed", hostId: "h2" }),
      ],
      deps,
      { hostId: "h1" },
    );
    expect(result.length).toBe(1);
    expect(result[0].hostId).toBe("h1");
  });
});
