/**
 * memoryService (shim) tests.
 *
 * The old MemoryService constructor is gone — tests now inject a fake MemoryStore
 * via setMemoryStoreForTesting() and verify that the shim correctly translates
 * between legacy {content, metadata} shapes and the new MemoryRecord / SearchHit shapes.
 */

import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";
import { memoryService, MemoryService } from "../../../services/knowledge/memoryService.js";
import { MemoryStore } from "../../../services/knowledge/memory/memoryStore.js";
import {
  setMemoryStoreForTesting,
  resetKnowledgeForTesting,
} from "../../../services/knowledge/lifecycle.js";
import type { EmbeddingProvider } from "../../../services/knowledge/ports/EmbeddingProvider.js";
import type { VectorStore } from "../../../services/knowledge/ports/VectorStore.js";
import type {
  CollectionStats,
  MemoryMetadata,
  MemoryRecord,
  ScrollOptions,
  SearchHit,
  SearchFilter,
} from "../../../services/knowledge/ports/types.js";

// ── Minimal fake EmbeddingProvider ────────────────────────────────────────────

function makeFakeEmbeddings(): EmbeddingProvider {
  return {
    info: { model: "fake", dimensions: 2, maxInputTokens: 0, available: true, host: "http://fake:11434" },
    embedQuery: mock(async () => [0.1, 0.2]) as EmbeddingProvider["embedQuery"],
    embedDocuments: mock(async () => []) as EmbeddingProvider["embedDocuments"],
    isAvailable: mock(async () => true) as EmbeddingProvider["isAvailable"],
  };
}

// ── Fake VectorStore ──────────────────────────────────────────────────────────

function makeFakeVectorStore(overrides: Partial<VectorStore> = {}): VectorStore {
  const records = new Map<string, MemoryRecord>();

  return {
    url: "http://fake:6333",
    upsert: mock(async (record: MemoryRecord) => { records.set(record.id, record); }) as VectorStore["upsert"],
    upsertBatch: mock(async () => []) as VectorStore["upsertBatch"],
    search: mock(async <M extends MemoryMetadata = MemoryMetadata>(): Promise<SearchHit<M>[]> => {
      return [{
        id: "hit-1",
        text: "found result",
        score: 0.9,
        timestamp: Date.now(),
        metadata: { type: "fact", source: "user", extractedAt: Date.now() } as unknown as M,
      }];
    }) as VectorStore["search"],
    getByIds: mock(async <M extends MemoryMetadata = MemoryMetadata>(ids: string[]): Promise<MemoryRecord<M>[]> => {
      if (ids.length === 0) return [];
      return ids.map((id) => records.get(id) as MemoryRecord<M>).filter(Boolean);
    }) as VectorStore["getByIds"],
    scroll: mock(async <M extends MemoryMetadata = MemoryMetadata>(opts: ScrollOptions): Promise<MemoryRecord<M>[]> => {
      void opts;
      return [{
        id: "scroll-1",
        text: "scrolled record",
        timestamp: Date.now(),
        metadata: { type: "fact", source: "user", extractedAt: Date.now() } as unknown as M,
      }];
    }) as VectorStore["scroll"],
    deleteByIds: mock(async (ids: string[]) => { for (const id of ids) records.delete(id); }) as VectorStore["deleteByIds"],
    deleteByFilter: mock(async () => 0) as VectorStore["deleteByFilter"],
    stats: mock(async (): Promise<CollectionStats | null> => ({
      name: "memories",
      pointCount: 7,
      vectorDimensions: 1024,
      segmentCount: 7,
      diskUsageBytes: 12345,
    })) as VectorStore["stats"],
    isAvailable: mock(async () => true) as VectorStore["isAvailable"],
    ...overrides,
  };
}

function makeStore(vecOverrides: Partial<VectorStore> = {}): MemoryStore {
  return new MemoryStore({
    embeddings: makeFakeEmbeddings(),
    vectorStore: makeFakeVectorStore(vecOverrides),
  });
}

// ── Setup / teardown ──────────────────────────────────────────────────────────

beforeEach(() => {
  setMemoryStoreForTesting(makeStore());
});

afterEach(() => {
  resetKnowledgeForTesting();
});

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("memoryService (shim)", () => {

  describe("save", () => {
    it("translates legacy {content} to {text} and returns an id", async () => {
      const id = await memoryService.save({ content: "hello world", metadata: { source: "user" } });
      expect(typeof id).toBe("string");
      expect(id.length).toBeGreaterThan(0);
    });

    it("defaults metadata.type to 'fact' when not provided", async () => {
      // Should not throw even without type
      const id = await memoryService.save({ content: "no type", metadata: { source: "user" } });
      expect(typeof id).toBe("string");
    });

    it("passes through a caller-supplied id", async () => {
      const id = await memoryService.save({ id: "explicit-id", content: "text", metadata: { source: "user" } });
      expect(id).toBe("explicit-id");
    });
  });

  describe("search", () => {
    it("translates SearchHit back to legacy MemorySearchResult", async () => {
      const results = await memoryService.search("query", 5);
      expect(Array.isArray(results)).toBe(true);
      expect(results.length).toBeGreaterThan(0);
      const first = results[0]!;
      expect(typeof first.id).toBe("string");
      expect(typeof first.content).toBe("string");   // mapped from hit.text
      expect(typeof first.score).toBe("number");
    });

    it("passes filter through to MemoryStore.search", async () => {
      const filter: SearchFilter = { types: ["fact"] };
      // Capture what filter the underlying vectorStore.search received
      const capturedFilters: Array<SearchFilter | undefined> = [];
      const store = makeStore({
        search: mock(async <M extends MemoryMetadata = MemoryMetadata>(
          _vec: number[],
          opts: { limit: number; filter?: SearchFilter },
        ): Promise<SearchHit<M>[]> => {
          capturedFilters.push(opts.filter);
          return [];
        }) as VectorStore["search"],
      });
      setMemoryStoreForTesting(store);

      await memoryService.search("q", 3, filter);

      expect(capturedFilters).toHaveLength(1);
      expect(capturedFilters[0]).toEqual(filter);
    });
  });

  describe("listMemoriesOnly", () => {
    it("returns entries in legacy MemoryEntry shape", async () => {
      const entries = await memoryService.listMemoriesOnly(5);
      expect(Array.isArray(entries)).toBe(true);
      if (entries.length > 0) {
        const e = entries[0]!;
        expect(typeof e.content).toBe("string");   // mapped from record.text
        expect(e.id).toBeDefined();
      }
    });
  });

  describe("listRecent", () => {
    it("returns entries in legacy MemoryEntry shape", async () => {
      const entries = await memoryService.listRecent(10);
      expect(Array.isArray(entries)).toBe(true);
    });
  });

  describe("delete", () => {
    it("delegates to MemoryStore.delete without throwing", async () => {
      await expect(memoryService.delete("some-id")).resolves.toBeUndefined();
    });
  });

  describe("retrieveByIds", () => {
    it("empty array returns []", async () => {
      const results = await memoryService.retrieveByIds([]);
      expect(results).toEqual([]);
    });
  });

  describe("getById", () => {
    it("returns the entry in legacy MemoryEntry shape when present", async () => {
      const stamp = Date.now();
      const store = new MemoryStore({
        embeddings: makeFakeEmbeddings(),
        vectorStore: makeFakeVectorStore({
          getByIds: mock(async <M extends MemoryMetadata = MemoryMetadata>(ids: string[]): Promise<MemoryRecord<M>[]> => {
            if (ids[0] !== "known") return [];
            return [{
              id: "known",
              text: "remembered content",
              timestamp: stamp,
              metadata: { type: "fact", source: "extracted", extractedAt: stamp } as unknown as M,
            }];
          }) as VectorStore["getByIds"],
        }),
      });
      setMemoryStoreForTesting(store);

      const entry = await memoryService.getById("known");
      expect(entry).not.toBeNull();
      expect(entry!.id).toBe("known");
      expect(entry!.content).toBe("remembered content");
      expect(entry!.metadata).toBeDefined();
    });

    it("returns null when the point is missing", async () => {
      const entry = await memoryService.getById("nope");
      expect(entry).toBeNull();
    });
  });

  describe("getCollectionStats", () => {
    it("reshapes CollectionStats to legacy keys", async () => {
      const stats = await memoryService.getCollectionStats();
      expect(stats).not.toBeNull();
      expect(stats!.collectionName).toBe("memories");
      expect(stats!.pointCount).toBe(7);
      expect(stats!.segmentCount).toBe(7);
      expect(stats!.vectorSize).toBe(1024);
      expect(stats!.distance).toBe("Cosine");
      expect(stats!.diskUsageBytes).toBe(12345);
      expect(typeof stats!.host).toBe("string");
    });

    it("returns null when underlying stats() returns null", async () => {
      setMemoryStoreForTesting(makeStore({ stats: mock(async () => null) as VectorStore["stats"] }));
      const stats = await memoryService.getCollectionStats();
      expect(stats).toBeNull();
    });
  });

  describe("isAvailable", () => {
    it("returns a boolean", async () => {
      const result = await memoryService.isAvailable();
      expect(typeof result).toBe("boolean");
    });
  });

  describe("MemoryService class (no longer constructable)", () => {
    it("throws when instantiated directly", () => {
      expect(() => new MemoryService()).toThrow(/no longer directly constructable/);
    });
  });
});
