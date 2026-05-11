/**
 * Phase 2 tests for /api/knowledge/config endpoints.
 *
 * Covers GET (with apiKey redaction), POST /test (probes without persisting),
 * and PUT (persist + hot-swap via reconfigureKnowledge).
 */
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { Hono } from "hono";
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { knowledgeRoutes, setProbeConfigForTesting } from "../../routes/tools/knowledge.js";
import {
  setKnowledgeConfigPathForTesting,
  resetKnowledgeConfigForTesting,
} from "../../config/knowledgeConfig.js";
import {
  setClientBuilderForTesting,
  resetKnowledgeForTesting,
} from "../../services/knowledge/lifecycle.js";
import type { EmbeddingProvider } from "../../services/knowledge/ports/EmbeddingProvider.js";
import type { VectorStore } from "../../services/knowledge/ports/VectorStore.js";

const app = new Hono().route("/api", knowledgeRoutes);

function fakeEmbeddings(host: string): EmbeddingProvider {
  return {
    info: { model: "fake", dimensions: 4, maxInputTokens: 0, available: true, host },
    async embedQuery() { return [0, 0, 0, 0]; },
    async embedDocuments() { return []; },
    async isAvailable() { return true; },
  };
}
function fakeVectorStore(url: string): VectorStore {
  return {
    url,
    async upsert() {},
    async upsertBatch() { return []; },
    async search() { return []; },
    async getByIds() { return []; },
    async scroll() { return []; },
    async deleteByIds() {},
    async deleteByFilter() { return 0; },
    async stats() { return null; },
    async isAvailable() { return true; },
  };
}

describe("/api/knowledge/config", () => {
  let tmpDir: string;
  let cfgPath: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "kb-cfg-"));
    cfgPath = join(tmpDir, "knowledge-config.json");
    setKnowledgeConfigPathForTesting(cfgPath);
    setClientBuilderForTesting(async (cfg) => ({
      embeddings: fakeEmbeddings(cfg.embeddings.baseUrl),
      vectorStore: fakeVectorStore(cfg.vectorStore.url),
      memoryStore: {} as never,
    }));
    // Default to a successful probe; individual tests can override for sad paths.
    setProbeConfigForTesting(async (cfg) => ({
      vectorStore: { ok: true, vectorSize: cfg.embeddings.dimensions ?? 4 },
      embeddings: { ok: true, model: cfg.embeddings.model, dimensions: cfg.embeddings.dimensions ?? 4 },
    }));
  });

  afterEach(() => {
    setClientBuilderForTesting(null);
    setKnowledgeConfigPathForTesting(null);
    setProbeConfigForTesting(null);
    resetKnowledgeConfigForTesting();
    resetKnowledgeForTesting();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  describe("GET /api/knowledge/config", () => {
    it("returns the resolved config (built-in defaults when no file)", async () => {
      const res = await app.request("/api/knowledge/config");
      expect(res.status).toBe(200);
      const body = (await res.json()) as { vectorStore: { provider: string; collection: string; apiKey: string | null }; embeddings: { provider: string; model: string } };
      expect(body.vectorStore.provider).toBe("qdrant");
      expect(body.vectorStore.collection).toBe("memories");
      expect(body.embeddings.provider).toBe("ollama");
      expect(body.vectorStore.apiKey).toBeNull();
    });

    it("redacts apiKey to '***' when set", async () => {
      writeFileSync(cfgPath, JSON.stringify({
        vectorStore: { provider: "qdrant", url: "http://h:6333", collection: "memories", apiKey: "supersecret-token-xyz" },
      }));
      resetKnowledgeConfigForTesting();
      const res = await app.request("/api/knowledge/config");
      const body = (await res.json()) as { vectorStore: { apiKey: string } };
      expect(body.vectorStore.apiKey).toBe("***");
      // Must not leak the real key anywhere in the payload.
      expect(JSON.stringify(body)).not.toContain("supersecret-token-xyz");
    });
  });

  describe("POST /api/knowledge/config/test", () => {
    it("probes without persisting and returns dimensions", async () => {
      const res = await app.request("/api/knowledge/config/test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          vectorStore: { url: "http://probe:6333" },
          embeddings: { baseUrl: "http://probe:11434", model: "fake", dimensions: 4 },
        }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { vectorStore: { ok: boolean }; embeddings: { ok: boolean; dimensions?: number } };
      expect(body.vectorStore.ok).toBe(true);
      expect(body.embeddings.ok).toBe(true);
      expect(body.embeddings.dimensions).toBe(4);
      // No file written — /test must not persist.
      expect(existsSync(cfgPath)).toBe(false);
    });

    it("rejects malformed input with 400", async () => {
      const res = await app.request("/api/knowledge/config/test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ vectorStore: { url: 123 } }),
      });
      expect(res.status).toBe(400);
    });
  });

  describe("PUT /api/knowledge/config", () => {
    it("validates, persists, and reconfigures the subsystem", async () => {
      const res = await app.request("/api/knowledge/config", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          vectorStore: { url: "http://applied:6333", collection: "memories" },
          embeddings: { baseUrl: "http://applied:11434", model: "fake", dimensions: 4 },
        }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { config: { vectorStore: { url: string }; embeddings: { baseUrl: string } }; probe: { vectorStore: { ok: boolean } } };
      expect(body.config.vectorStore.url).toBe("http://applied:6333");
      expect(body.probe.vectorStore.ok).toBe(true);
      expect(existsSync(cfgPath)).toBe(true);
      const persisted = JSON.parse(readFileSync(cfgPath, "utf-8")) as { vectorStore: { url: string } };
      expect(persisted.vectorStore.url).toBe("http://applied:6333");
    });

    it("rejects with 422 when probe fails (no persistence)", async () => {
      setProbeConfigForTesting(async (cfg) => ({
        vectorStore: { ok: false, error: "unreachable" },
        embeddings: { ok: false, error: "unreachable", model: cfg.embeddings.model },
      }));
      const res = await app.request("/api/knowledge/config", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          vectorStore: { url: "http://127.0.0.1:1", collection: "memories", timeoutMs: 200 },
          embeddings: { baseUrl: "http://127.0.0.1:1", model: "x", dimensions: 4, timeoutMs: 200 },
        }),
      });
      expect(res.status).toBe(422);
      const body = (await res.json()) as { error: string; probe: { vectorStore: { ok: boolean }; embeddings: { ok: boolean } } };
      expect(body.error).toBe("probe failed");
      expect(body.probe.vectorStore.ok).toBe(false);
      expect(body.probe.embeddings.ok).toBe(false);
      expect(existsSync(cfgPath)).toBe(false);
    });

    it("rejects malformed body with 400", async () => {
      const res = await app.request("/api/knowledge/config", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: "not-json",
      });
      expect(res.status).toBe(400);
    });
  });
});
