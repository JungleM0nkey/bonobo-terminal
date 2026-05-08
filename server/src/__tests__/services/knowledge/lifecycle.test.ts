import { describe, it, expect, beforeEach } from "bun:test";
import {
  getEmbeddingProvider,
  getVectorStore,
  setEmbeddingProviderForTesting,
  setVectorStoreForTesting,
  resetKnowledgeForTesting,
} from "../../../services/knowledge/lifecycle.js";
import type { EmbeddingProvider } from "../../../services/knowledge/ports/EmbeddingProvider.js";
import type { VectorStore } from "../../../services/knowledge/ports/VectorStore.js";

describe("knowledge lifecycle registry", () => {
  beforeEach(() => resetKnowledgeForTesting());

  it("getEmbeddingProvider throws before init", () => {
    expect(() => getEmbeddingProvider()).toThrow(/not initialized/);
  });

  it("getVectorStore throws before init", () => {
    expect(() => getVectorStore()).toThrow(/not initialized/);
  });

  it("setEmbeddingProviderForTesting + getEmbeddingProvider round-trips", () => {
    const fake = { info: { model: "f", dimensions: 4, maxInputTokens: 0, available: true, host: "http://fake:11434" } } as EmbeddingProvider;
    setEmbeddingProviderForTesting(fake);
    expect(getEmbeddingProvider()).toBe(fake);
  });

  it("setVectorStoreForTesting + getVectorStore round-trips", () => {
    const fake = {} as VectorStore;
    setVectorStoreForTesting(fake);
    expect(getVectorStore()).toBe(fake);
  });

  it("resetKnowledgeForTesting clears both", () => {
    setEmbeddingProviderForTesting({} as EmbeddingProvider);
    setVectorStoreForTesting({} as VectorStore);
    resetKnowledgeForTesting();
    expect(() => getEmbeddingProvider()).toThrow();
    expect(() => getVectorStore()).toThrow();
  });
});
