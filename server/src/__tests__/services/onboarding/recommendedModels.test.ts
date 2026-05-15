import { describe, it, expect } from "bun:test";
import {
  loadRecommendedModels,
  lookupRecommendation,
  assertNoRecommendedModelDrift,
} from "../../../services/onboarding/recommendedModels.js";

describe("recommendedModels", () => {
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
