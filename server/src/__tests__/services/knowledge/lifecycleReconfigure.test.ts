import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  reconfigureKnowledge,
  getEmbeddingProvider,
  getVectorStore,
  getMemoryStore,
  setClientBuilderForTesting,
  resetKnowledgeForTesting,
} from "../../../services/knowledge/lifecycle.js";
import {
  setKnowledgeConfigPathForTesting,
  resetKnowledgeConfigForTesting,
  type KnowledgeConfig,
} from "../../../config/knowledgeConfig.js";
import type { EmbeddingProvider } from "../../../services/knowledge/ports/EmbeddingProvider.js";
import type { VectorStore } from "../../../services/knowledge/ports/VectorStore.js";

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

const cfgA: KnowledgeConfig = {
  vectorStore: { provider: "qdrant", url: "http://host-a:6333", collection: "memories", apiKey: null, timeoutMs: 5000 },
  embeddings: { provider: "ollama", baseUrl: "http://host-a:11434", model: "m", dimensions: 4, timeoutMs: 5000, cacheSize: 1, maxInputTokens: 512 },
};
const cfgB: KnowledgeConfig = {
  vectorStore: { provider: "qdrant", url: "http://host-b:6333", collection: "memories", apiKey: null, timeoutMs: 5000 },
  embeddings: { provider: "ollama", baseUrl: "http://host-b:11434", model: "m", dimensions: 4, timeoutMs: 5000, cacheSize: 1, maxInputTokens: 512 },
};

describe("reconfigureKnowledge", () => {
  let tmpDir: string;
  let cfgPath: string;

  beforeEach(() => {
    resetKnowledgeForTesting();
    tmpDir = mkdtempSync(join(tmpdir(), "kb-recfg-"));
    cfgPath = join(tmpDir, "knowledge-config.json");
    setKnowledgeConfigPathForTesting(cfgPath);
  });

  afterEach(() => {
    setClientBuilderForTesting(null);
    setKnowledgeConfigPathForTesting(null);
    resetKnowledgeConfigForTesting();
    resetKnowledgeForTesting();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("swaps clients and persists config", async () => {
    setClientBuilderForTesting(async (cfg) => ({
      embeddings: fakeEmbeddings(cfg.embeddings.baseUrl),
      vectorStore: fakeVectorStore(cfg.vectorStore.url),
      memoryStore: { _tag: cfg.vectorStore.url } as unknown as ReturnType<typeof getMemoryStore>,
    }));

    const r1 = await reconfigureKnowledge(cfgA);
    expect(r1.config.vectorStore.url).toBe("http://host-a:6333");
    expect(getVectorStore().url).toBe("http://host-a:6333");
    expect(getEmbeddingProvider().info.host).toBe("http://host-a:11434");
    expect(existsSync(cfgPath)).toBe(true);
    const persistedA = JSON.parse(readFileSync(cfgPath, "utf-8"));
    expect(persistedA.vectorStore.url).toBe("http://host-a:6333");

    await reconfigureKnowledge(cfgB);
    expect(getVectorStore().url).toBe("http://host-b:6333");
    expect(getEmbeddingProvider().info.host).toBe("http://host-b:11434");
    const persistedB = JSON.parse(readFileSync(cfgPath, "utf-8"));
    expect(persistedB.vectorStore.url).toBe("http://host-b:6333");
  });

  it("aborts swap on builder failure without mutating state", async () => {
    setClientBuilderForTesting(async (cfg) => ({
      embeddings: fakeEmbeddings(cfg.embeddings.baseUrl),
      vectorStore: fakeVectorStore(cfg.vectorStore.url),
      memoryStore: {} as ReturnType<typeof getMemoryStore>,
    }));
    await reconfigureKnowledge(cfgA);
    const oldUrl = getVectorStore().url;

    setClientBuilderForTesting(async () => {
      throw new Error("upstream unreachable");
    });
    await expect(reconfigureKnowledge(cfgB)).rejects.toThrow(/upstream unreachable/);

    // Old clients still in place; persisted file still cfgA.
    expect(getVectorStore().url).toBe(oldUrl);
    const persisted = JSON.parse(readFileSync(cfgPath, "utf-8"));
    expect(persisted.vectorStore.url).toBe("http://host-a:6333");
  });

  it("serializes concurrent swaps via mutex", async () => {
    const events: string[] = [];
    let counter = 0;
    setClientBuilderForTesting(async (cfg) => {
      const id = ++counter;
      events.push(`start-${id}-${cfg.vectorStore.url}`);
      await new Promise((r) => setTimeout(r, 20));
      events.push(`end-${id}-${cfg.vectorStore.url}`);
      return {
        embeddings: fakeEmbeddings(cfg.embeddings.baseUrl),
        vectorStore: fakeVectorStore(cfg.vectorStore.url),
        memoryStore: {} as ReturnType<typeof getMemoryStore>,
      };
    });

    const [a, b] = await Promise.all([reconfigureKnowledge(cfgA), reconfigureKnowledge(cfgB)]);
    expect(a.config.vectorStore.url).toBe("http://host-a:6333");
    expect(b.config.vectorStore.url).toBe("http://host-b:6333");
    // First builder run finished before the second started (no interleaving).
    expect(events).toEqual([
      "start-1-http://host-a:6333",
      "end-1-http://host-a:6333",
      "start-2-http://host-b:6333",
      "end-2-http://host-b:6333",
    ]);
  });

  it("getMemoryStore throws while a swap is in flight", async () => {
    let release: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    setClientBuilderForTesting(async (cfg) => {
      await gate;
      return {
        embeddings: fakeEmbeddings(cfg.embeddings.baseUrl),
        vectorStore: fakeVectorStore(cfg.vectorStore.url),
        memoryStore: {} as ReturnType<typeof getMemoryStore>,
      };
    });

    const swap = reconfigureKnowledge(cfgA);
    // While builder is awaiting the gate, getter should refuse.
    await new Promise((r) => setTimeout(r, 5));
    expect(() => getMemoryStore()).toThrow(/reconfiguring/);
    release!();
    await swap;
    // After swap completes, getter resolves.
    expect(getVectorStore().url).toBe("http://host-a:6333");
  });
});
