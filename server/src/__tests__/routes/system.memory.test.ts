/**
 * Tests for GET /api/system/memory/:id — the lazy-load route the 3D-context
 * detail panel uses after a user clicks a memory node. Memory bodies are no
 * longer inlined in the /system/memory-graph payload.
 *
 * Scenarios:
 * 1. Happy path: existing point → 200 with { id, content, source?, createdAt? }.
 * 2. Missing point → 404.
 * 3. Store unavailable → 503.
 * 4. Blank :id → 400.
 */

import { describe, it, expect, afterEach, mock } from "bun:test";
import { Hono } from "hono";
import { systemRoutes } from "../../routes/system/system.js";
import { MemoryStore } from "../../services/knowledge/memory/memoryStore.js";
import {
  setMemoryStoreForTesting,
  resetKnowledgeForTesting,
} from "../../services/knowledge/lifecycle.js";
import type { EmbeddingProvider } from "../../services/knowledge/ports/EmbeddingProvider.js";
import type { VectorStore } from "../../services/knowledge/ports/VectorStore.js";
import type {
  CollectionStats,
  MemoryMetadata,
  MemoryRecord,
  ScrollOptions,
  SearchHit,
} from "../../services/knowledge/ports/types.js";

const app = new Hono().route("/api", systemRoutes);

// ── Fixtures ────────────────────────────────────────────────────────────

function fakeEmbeddings(): EmbeddingProvider {
  return {
    info: { model: "fake", dimensions: 2, maxInputTokens: 0, available: true, host: "http://fake:11434" },
    embedQuery: mock(async () => [0.1, 0.2]) as EmbeddingProvider["embedQuery"],
    embedDocuments: mock(async () => []) as EmbeddingProvider["embedDocuments"],
    isAvailable: mock(async () => true) as EmbeddingProvider["isAvailable"],
  };
}

function fakeVectorStore(records: MemoryRecord[], opts: { isAvailable?: boolean; throwOnGet?: boolean } = {}): VectorStore {
  const byId = new Map(records.map((r) => [r.id, r]));
  return {
    url: "http://fake:6333",
    upsert: mock(async () => undefined) as VectorStore["upsert"],
    upsertBatch: mock(async () => []) as VectorStore["upsertBatch"],
    search: mock(async <M extends MemoryMetadata = MemoryMetadata>(): Promise<SearchHit<M>[]> => []) as VectorStore["search"],
    getByIds: mock(async <M extends MemoryMetadata = MemoryMetadata>(ids: string[]): Promise<MemoryRecord<M>[]> => {
      if (opts.throwOnGet) throw new Error("simulated qdrant outage");
      return ids
        .map((id) => byId.get(id))
        .filter((r): r is MemoryRecord => Boolean(r)) as MemoryRecord<M>[];
    }) as VectorStore["getByIds"],
    scroll: mock(async <M extends MemoryMetadata = MemoryMetadata>(_o: ScrollOptions): Promise<MemoryRecord<M>[]> => []) as VectorStore["scroll"],
    deleteByIds: mock(async () => undefined) as VectorStore["deleteByIds"],
    deleteByFilter: mock(async () => 0) as VectorStore["deleteByFilter"],
    stats: mock(async (): Promise<CollectionStats | null> => null) as VectorStore["stats"],
    isAvailable: mock(async () => opts.isAvailable ?? true) as VectorStore["isAvailable"],
  };
}

function installStore(records: MemoryRecord[], opts: { isAvailable?: boolean; throwOnGet?: boolean } = {}) {
  const store = new MemoryStore({
    embeddings: fakeEmbeddings(),
    vectorStore: fakeVectorStore(records, opts),
  });
  setMemoryStoreForTesting(store);
}

afterEach(() => {
  resetKnowledgeForTesting();
});

// ── Tests ───────────────────────────────────────────────────────────────

describe("GET /api/system/memory/:id", () => {
  it("returns the memory body for an existing point", async () => {
    const created = new Date("2026-04-01T12:00:00Z").toISOString();
    installStore([
      {
        id: "uuid-1",
        text: "Granite 4.0 350M is the local summarizer.",
        timestamp: Date.parse(created),
        metadata: {
          type: "fact",
          source: "extracted",
          extractedAt: Date.parse(created),
          timestamp: created,
        } as unknown as MemoryMetadata,
      },
    ]);

    const res = await app.request("/api/system/memory/uuid-1");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      id: string;
      content: string;
      source?: string;
      createdAt?: string;
    };
    expect(body.id).toBe("uuid-1");
    expect(body.content).toBe("Granite 4.0 350M is the local summarizer.");
    expect(body.source).toBe("extracted");
    expect(body.createdAt).toBe(created);
  });

  it("returns 404 when the point is missing", async () => {
    installStore([]);
    const res = await app.request("/api/system/memory/missing-id");
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/not found/i);
  });

  it("returns 503 when the memory store is unavailable", async () => {
    installStore([], { isAvailable: false });
    const res = await app.request("/api/system/memory/some-id");
    expect(res.status).toBe(503);
  });

  it("returns 503 when the underlying lookup throws", async () => {
    installStore([{ id: "id-x", text: "x", timestamp: 0, metadata: {} as unknown as MemoryMetadata }], {
      isAvailable: true,
      throwOnGet: true,
    });
    const res = await app.request("/api/system/memory/id-x");
    expect(res.status).toBe(503);
  });
});
