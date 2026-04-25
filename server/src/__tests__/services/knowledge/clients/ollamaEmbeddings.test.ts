import { describe, it, expect } from "bun:test";
import { OllamaEmbeddings } from "../../../../services/knowledge/clients/ollamaEmbeddings.js";

describe("OllamaEmbeddings (EmbeddingProvider impl)", () => {
  it("info exposes model/dimensions/maxInputTokens/available shape", () => {
    const e = new OllamaEmbeddings({ baseUrl: "http://127.0.0.1:99999", model: "test", dimensions: 4 });
    expect(e.info.model).toBe("test");
    expect(e.info.dimensions).toBe(4);
    expect(typeof e.info.maxInputTokens).toBe("number");
    expect(typeof e.info.available).toBe("boolean");
  });

  it("embedQuery throws on transport failure (unreachable)", async () => {
    const e = new OllamaEmbeddings({ baseUrl: "http://127.0.0.1:99999", model: "test", dimensions: 4 });
    await expect(e.embedQuery("hello")).rejects.toThrow();
  });

  it("embedDocuments throws on transport failure (unreachable, whole-batch-fail)", async () => {
    const e = new OllamaEmbeddings({ baseUrl: "http://127.0.0.1:99999", model: "test", dimensions: 4 });
    await expect(e.embedDocuments(["a", "b", "c"])).rejects.toThrow();
  });

  it("isAvailable returns false on unreachable host", async () => {
    const e = new OllamaEmbeddings({ baseUrl: "http://127.0.0.1:99999", model: "test", dimensions: 4 });
    expect(await e.isAvailable()).toBe(false);
  });

  it("getCacheStats exposes hits/misses counters", () => {
    const e = new OllamaEmbeddings({ baseUrl: "http://127.0.0.1:99999", model: "test", dimensions: 4 });
    const stats = e.getCacheStats();
    expect(stats).toHaveProperty("hits");
    expect(stats).toHaveProperty("misses");
    expect(stats).toHaveProperty("size");
    expect(typeof stats.hits).toBe("number");
  });
});
