/**
 * MemoryStore tests — validates embed-then-store behavior using
 * fake EmbeddingProvider + fake VectorStore (no mock.module, no real services).
 */

import { describe, it, expect, mock, beforeEach } from "bun:test";
import { MemoryStore } from "../../../../services/knowledge/memory/memoryStore.js";
import type { EmbeddingProvider } from "../../../../services/knowledge/ports/EmbeddingProvider.js";
import type { VectorStore } from "../../../../services/knowledge/ports/VectorStore.js";
import type {
  CollectionStats,
  MemoryMetadata,
  MemoryRecord,
  ScrollOptions,
  SearchFilter,
  SearchHit,
} from "../../../../services/knowledge/ports/types.js";

// ── Fake EmbeddingProvider ─────────────────────────────────────────────────────

function makeFakeEmbeddings(overrides: Partial<EmbeddingProvider> = {}): EmbeddingProvider & {
  embedQueryCalls: string[];
} {
  const embedQueryCalls: string[] = [];
  return {
    info: { model: "fake", dimensions: 3, maxInputTokens: 512, available: true, host: "http://fake:11434" },
    embedQuery: mock(async (text: string) => {
      embedQueryCalls.push(text);
      return [0.1, 0.2, 0.3];
    }) as EmbeddingProvider["embedQuery"],
    embedDocuments: mock(async () => []) as EmbeddingProvider["embedDocuments"],
    isAvailable: mock(async () => true) as EmbeddingProvider["isAvailable"],
    embedQueryCalls,
    ...overrides,
  };
}

// ── Fake VectorStore (in-memory Map) ──────────────────────────────────────────

interface FakeVectorStore extends VectorStore {
  _records: Map<string, MemoryRecord>;
  upsertCalls: Array<{ record: MemoryRecord; vector: number[] }>;
  searchCalls: Array<{ vector: number[]; options: { limit: number; filter?: SearchFilter } }>;
  scrollCalls: ScrollOptions[];
  deleteByIdsCalls: string[][];
  getByIdsCalls: string[][];
}

function makeFakeVectorStore(overrides: Partial<VectorStore> = {}): FakeVectorStore {
  const _records = new Map<string, MemoryRecord>();
  const upsertCalls: Array<{ record: MemoryRecord; vector: number[] }> = [];
  const searchCalls: Array<{ vector: number[]; options: { limit: number; filter?: SearchFilter } }> = [];
  const scrollCalls: ScrollOptions[] = [];
  const deleteByIdsCalls: string[][] = [];
  const getByIdsCalls: string[][] = [];

  return {
    url: "http://fake:6333",
    _records,
    upsertCalls,
    searchCalls,
    scrollCalls,
    deleteByIdsCalls,
    getByIdsCalls,

    upsert: mock(async (record: MemoryRecord, vector: number[]) => {
      upsertCalls.push({ record, vector });
      _records.set(record.id, record);
    }) as VectorStore["upsert"],

    upsertBatch: mock(async () => []) as VectorStore["upsertBatch"],

    search: mock(async <M extends MemoryMetadata = MemoryMetadata>(
      vector: number[],
      options: { limit: number; filter?: SearchFilter },
    ): Promise<SearchHit<M>[]> => {
      searchCalls.push({ vector, options });
      return [] as SearchHit<M>[];
    }) as VectorStore["search"],

    getByIds: mock(async <M extends MemoryMetadata = MemoryMetadata>(
      ids: string[],
    ): Promise<MemoryRecord<M>[]> => {
      getByIdsCalls.push(ids);
      if (ids.length === 0) return [];
      return ids
        .map((id) => _records.get(id) as MemoryRecord<M> | undefined)
        .filter((r): r is MemoryRecord<M> => r !== undefined);
    }) as VectorStore["getByIds"],

    scroll: mock(async <M extends MemoryMetadata = MemoryMetadata>(
      options: ScrollOptions,
    ): Promise<MemoryRecord<M>[]> => {
      scrollCalls.push(options);
      return [] as MemoryRecord<M>[];
    }) as VectorStore["scroll"],

    deleteByIds: mock(async (ids: string[]) => {
      deleteByIdsCalls.push(ids);
      for (const id of ids) _records.delete(id);
    }) as VectorStore["deleteByIds"],

    deleteByFilter: mock(async () => 0) as VectorStore["deleteByFilter"],

    stats: mock(async (): Promise<CollectionStats | null> => ({
      name: "memories",
      pointCount: 42,
      vectorDimensions: 3,
    })) as VectorStore["stats"],

    isAvailable: mock(async () => true) as VectorStore["isAvailable"],

    ...overrides,
  };
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function makeFactMetadata(): MemoryMetadata {
  return {
    type: "fact",
    source: "user",
    extractedAt: Date.now(),
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("MemoryStore", () => {
  let embed: ReturnType<typeof makeFakeEmbeddings>;
  let vec: FakeVectorStore;
  let store: MemoryStore;

  beforeEach(() => {
    embed = makeFakeEmbeddings();
    vec = makeFakeVectorStore();
    store = new MemoryStore({ embeddings: embed, vectorStore: vec });
  });

  // ── save ───────────────────────────────────────────────────────────────────

  describe("save", () => {
    it("returns the auto-generated id", async () => {
      const id = await store.save({ text: "hello", metadata: makeFactMetadata() });
      expect(typeof id).toBe("string");
      expect(id.length).toBeGreaterThan(0);
    });

    it("honors a caller-supplied id", async () => {
      const id = await store.save({ id: "custom-id", text: "hello", metadata: makeFactMetadata() });
      expect(id).toBe("custom-id");
    });

    it("calls embedQuery exactly once with the entry text", async () => {
      await store.save({ text: "embed me", metadata: makeFactMetadata() });
      expect(embed.embedQueryCalls).toHaveLength(1);
      expect(embed.embedQueryCalls[0]).toBe("embed me");
    });

    it("calls vectorStore.upsert with the returned vector", async () => {
      await store.save({ text: "vec test", metadata: makeFactMetadata() });
      expect(vec.upsertCalls).toHaveLength(1);
      expect(vec.upsertCalls[0]!.vector).toEqual([0.1, 0.2, 0.3]);
    });

    it("sets timestamp to a number approximating Date.now()", async () => {
      const before = Date.now();
      const id = await store.save({ text: "ts test", metadata: makeFactMetadata() });
      const after = Date.now();
      const stored = vec._records.get(id);
      expect(stored).toBeDefined();
      expect(stored!.timestamp).toBeGreaterThanOrEqual(before);
      expect(stored!.timestamp).toBeLessThanOrEqual(after);
    });

    it("round-trips: stored record has same text and metadata", async () => {
      const md = makeFactMetadata();
      const id = await store.save({ text: "round trip", metadata: md });
      const records = await store.retrieveByIds([id]);
      expect(records).toHaveLength(1);
      expect(records[0]!.text).toBe("round trip");
      expect(records[0]!.metadata).toEqual(md);
    });
  });

  // ── search ─────────────────────────────────────────────────────────────────

  describe("search", () => {
    it("calls embedQuery once with the query string", async () => {
      await store.search("find stuff", 5);
      expect(embed.embedQueryCalls).toHaveLength(1);
      expect(embed.embedQueryCalls[0]).toBe("find stuff");
    });

    it("forwards limit and filter to vectorStore.search", async () => {
      const filter: SearchFilter = { types: ["fact"] };
      await store.search("query", 7, filter);
      expect(vec.searchCalls).toHaveLength(1);
      expect(vec.searchCalls[0]!.options.limit).toBe(7);
      expect(vec.searchCalls[0]!.options.filter).toEqual(filter);
    });

    it("passes the embedding vector to vectorStore.search", async () => {
      await store.search("some query", 3);
      expect(vec.searchCalls[0]!.vector).toEqual([0.1, 0.2, 0.3]);
    });
  });

  // ── listMemoriesOnly ───────────────────────────────────────────────────────

  describe("listMemoriesOnly", () => {
    it("forwards { filter: { types: ['fact'] }, limit, recentFirst: true }", async () => {
      await store.listMemoriesOnly(10);
      expect(vec.scrollCalls).toHaveLength(1);
      expect(vec.scrollCalls[0]).toEqual({
        filter: { types: ["fact"] },
        limit: 10,
        recentFirst: true,
      });
    });
  });

  // ── listRecent ─────────────────────────────────────────────────────────────

  describe("listRecent", () => {
    it("forwards { limit, recentFirst: true } with no filter", async () => {
      await store.listRecent(20);
      expect(vec.scrollCalls).toHaveLength(1);
      const call = vec.scrollCalls[0]!;
      expect(call.limit).toBe(20);
      expect(call.recentFirst).toBe(true);
      expect(call.filter).toBeUndefined();
    });
  });

  // ── delete ─────────────────────────────────────────────────────────────────

  describe("delete", () => {
    it("forwards to vectorStore.deleteByIds([id])", async () => {
      await store.delete("del-me");
      expect(vec.deleteByIdsCalls).toHaveLength(1);
      expect(vec.deleteByIdsCalls[0]).toEqual(["del-me"]);
    });
  });

  // ── retrieveByIds ──────────────────────────────────────────────────────────

  describe("retrieveByIds", () => {
    it("empty array returns []", async () => {
      const results = await store.retrieveByIds([]);
      expect(results).toEqual([]);
      // Delegated to VectorStore which short-circuits for empty arrays
      expect(vec.getByIdsCalls).toHaveLength(1);
      expect(vec.getByIdsCalls[0]).toEqual([]);
    });

    it("returns records for known ids", async () => {
      const id = await store.save({ text: "retrieve me", metadata: makeFactMetadata() });
      const records = await store.retrieveByIds([id]);
      expect(records).toHaveLength(1);
      expect(records[0]!.text).toBe("retrieve me");
    });
  });

  // ── getCollectionStats ─────────────────────────────────────────────────────

  describe("getCollectionStats", () => {
    it("delegates to vectorStore.stats()", async () => {
      const stats = await store.getCollectionStats();
      expect(stats).not.toBeNull();
      expect(stats!.name).toBe("memories");
      expect(stats!.pointCount).toBe(42);
    });

    it("returns null when vectorStore.stats() returns null", async () => {
      vec.stats = mock(async () => null) as VectorStore["stats"];
      const stats = await store.getCollectionStats();
      expect(stats).toBeNull();
    });
  });

  // ── isAvailable ────────────────────────────────────────────────────────────

  describe("isAvailable", () => {
    it("returns true when both embeddings and vectorStore are available", async () => {
      const result = await store.isAvailable();
      expect(result).toBe(true);
    });

    it("returns false when embeddings are unavailable", async () => {
      embed.isAvailable = mock(async () => false) as EmbeddingProvider["isAvailable"];
      const result = await store.isAvailable();
      expect(result).toBe(false);
    });

    it("returns false when vectorStore is unavailable", async () => {
      vec.isAvailable = mock(async () => false) as VectorStore["isAvailable"];
      const result = await store.isAvailable();
      expect(result).toBe(false);
    });

    it("returns false when EITHER is unavailable (embedding false, vec true)", async () => {
      embed.isAvailable = mock(async () => false) as EmbeddingProvider["isAvailable"];
      vec.isAvailable = mock(async () => true) as VectorStore["isAvailable"];
      expect(await store.isAvailable()).toBe(false);
    });

    it("returns false when EITHER is unavailable (embedding true, vec false)", async () => {
      embed.isAvailable = mock(async () => true) as EmbeddingProvider["isAvailable"];
      vec.isAvailable = mock(async () => false) as VectorStore["isAvailable"];
      expect(await store.isAvailable()).toBe(false);
    });
  });
});
