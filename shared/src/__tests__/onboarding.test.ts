import { describe, it, expect } from "bun:test";
import { BindingSuggestionSchema, ModelGapSchema } from "../onboarding.js";

describe("onboarding shared schemas", () => {
  it("parses a valid BindingSuggestion", () => {
    const result = BindingSuggestionSchema.safeParse({
      capability: "embed",
      hostId: "host_abc",
      providerId: "ollama",
      port: 11434,
      modelHint: "pplx-embed-v1",
    });
    expect(result.success).toBe(true);
  });

  it("rejects BindingSuggestion missing required fields", () => {
    const result = BindingSuggestionSchema.safeParse({
      capability: "embed",
      hostId: "host_abc",
      // missing providerId, port
    });
    expect(result.success).toBe(false);
  });

  it("parses a ModelGap with status=ok and no recommended", () => {
    const result = ModelGapSchema.safeParse({
      capability: "summarize",
      hostId: "host_x",
      providerId: "ollama",
      status: "ok",
    });
    expect(result.success).toBe(true);
  });

  it("parses a ModelGap with recommended", () => {
    const result = ModelGapSchema.safeParse({
      capability: "embed",
      hostId: "host_x",
      providerId: "ollama",
      status: "missing-model",
      recommended: {
        repoId: "ollama:argus-ai/pplx-embed-v1:q8_0",
        rationale: "Default embedder",
      },
    });
    expect(result.success).toBe(true);
  });
});
