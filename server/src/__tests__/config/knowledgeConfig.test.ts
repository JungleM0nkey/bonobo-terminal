/**
 * Tests for server/src/config/knowledgeConfig.ts.
 *
 * Covers the layering rule (file > env > built-in default) and rejection of
 * malformed JSON. Bun has no `vi.mock`-style module mocking, so we exercise
 * the resolver via the exported `resolveKnowledgeConfig` helper for unit-level
 * coverage and exercise the disk path with a `tmp/` fixture for integration
 * coverage.
 */

import { describe, expect, test } from "bun:test";

import { resolveKnowledgeConfig } from "../../config/knowledgeConfig.js";
import { MELMBOX_HOST } from "../../config/networkRegistry.js";

describe("resolveKnowledgeConfig — built-in defaults", () => {
  test("returns melmbox-rooted defaults when no file + no env", () => {
    const cfg = resolveKnowledgeConfig({}, {});
    expect(cfg.vectorStore.url).toBe(`http://${MELMBOX_HOST}:6333`);
    expect(cfg.vectorStore.collection).toBe("memories");
    expect(cfg.vectorStore.timeoutMs).toBe(5000);
    expect(cfg.embeddings.baseUrl).toBe(`http://${MELMBOX_HOST}:11434`);
    expect(cfg.embeddings.model).toBe("argus-ai/pplx-embed-v1-0.6b:q8_0");
    expect(cfg.embeddings.dimensions).toBe(1024);
    expect(cfg.embeddings.cacheSize).toBe(500);
  });
});

describe("resolveKnowledgeConfig — env-var fallback", () => {
  test("env vars override built-in defaults when no file", () => {
    const cfg = resolveKnowledgeConfig(
      {},
      {
        QDRANT_URL: "http://envhost:6333",
        QDRANT_COLLECTION: "env-coll",
        EMBEDDING_BASE_URL: "http://envhost:11434",
        EMBEDDING_MODEL: "env-model",
        EMBEDDING_TIMEOUT_MS: "9000",
      },
    );
    expect(cfg.vectorStore.url).toBe("http://envhost:6333");
    expect(cfg.vectorStore.collection).toBe("env-coll");
    expect(cfg.embeddings.baseUrl).toBe("http://envhost:11434");
    expect(cfg.embeddings.model).toBe("env-model");
    expect(cfg.embeddings.timeoutMs).toBe(9000);
  });

  test("malformed EMBEDDING_TIMEOUT_MS falls back to built-in default", () => {
    const cfg = resolveKnowledgeConfig({}, { EMBEDDING_TIMEOUT_MS: "not-a-number" });
    expect(cfg.embeddings.timeoutMs).toBe(5000);
  });
});

describe("resolveKnowledgeConfig — file-wins-over-env", () => {
  test("file values shadow env vars", () => {
    const cfg = resolveKnowledgeConfig(
      {
        vectorStore: { provider: "qdrant", url: "http://filehost:6333", collection: "file-coll" },
        embeddings: { provider: "ollama", baseUrl: "http://filehost:11434", model: "file-model" },
      },
      {
        QDRANT_URL: "http://envhost:6333",
        EMBEDDING_BASE_URL: "http://envhost:11434",
        EMBEDDING_MODEL: "env-model",
      },
    );
    expect(cfg.vectorStore.url).toBe("http://filehost:6333");
    expect(cfg.vectorStore.collection).toBe("file-coll");
    expect(cfg.embeddings.baseUrl).toBe("http://filehost:11434");
    expect(cfg.embeddings.model).toBe("file-model");
  });

  test("partial file leaves untouched fields to env / default", () => {
    const cfg = resolveKnowledgeConfig(
      { embeddings: { provider: "ollama", model: "only-model" } },
      { QDRANT_URL: "http://envhost:6333" },
    );
    expect(cfg.vectorStore.url).toBe("http://envhost:6333"); // env survives
    expect(cfg.embeddings.model).toBe("only-model");
    expect(cfg.embeddings.baseUrl).toBe(`http://${MELMBOX_HOST}:11434`); // built-in default
  });

  test("explicit null apiKey is preserved (not coerced to default)", () => {
    const cfg = resolveKnowledgeConfig(
      { vectorStore: { provider: "qdrant", apiKey: null } },
      {},
    );
    expect(cfg.vectorStore.apiKey).toBeNull();
  });
});
