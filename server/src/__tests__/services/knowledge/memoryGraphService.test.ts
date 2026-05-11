/**
 * memoryGraphService — payload-shape assertions.
 *
 * After the Phase 2 redesign (2026-05-11) the graph response no longer inlines
 * `fullContent` for memory nodes (saves ~2000 chars × N memories per refresh).
 * Memory bodies are lazy-loaded via GET /api/system/memory/:id.
 *
 * This test confirms:
 *  - memory nodes carry the Qdrant point ID as their `id` AND `pointId`,
 *  - `fullContent` on memory nodes is empty,
 *  - non-memory nodes (the conversation system + turn nodes) keep their
 *    inlined content.
 */

import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";
import { buildMemoryGraph } from "../../../services/knowledge/memoryGraphService.js";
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
} from "../../../services/knowledge/ports/types.js";
import type { ChatMessage } from "../../../types/index.js";

function fakeEmbeddings(): EmbeddingProvider {
  return {
    info: { model: "fake", dimensions: 2, maxInputTokens: 0, available: true, host: "http://fake:11434" },
    embedQuery: mock(async () => [0.1, 0.2]) as EmbeddingProvider["embedQuery"],
    embedDocuments: mock(async (texts: string[]) => texts.map(() => [0.1, 0.2])) as EmbeddingProvider["embedDocuments"],
    isAvailable: mock(async () => true) as EmbeddingProvider["isAvailable"],
  };
}

function fakeVectorStore(memoryRecords: MemoryRecord[]): VectorStore {
  return {
    url: "http://fake:6333",
    upsert: mock(async () => undefined) as VectorStore["upsert"],
    upsertBatch: mock(async () => []) as VectorStore["upsertBatch"],
    search: mock(async <M extends MemoryMetadata = MemoryMetadata>(): Promise<SearchHit<M>[]> => []) as VectorStore["search"],
    getByIds: mock(async <M extends MemoryMetadata = MemoryMetadata>(): Promise<MemoryRecord<M>[]> => []) as VectorStore["getByIds"],
    scroll: mock(async <M extends MemoryMetadata = MemoryMetadata>(_o: ScrollOptions): Promise<MemoryRecord<M>[]> => {
      return memoryRecords as unknown as MemoryRecord<M>[];
    }) as VectorStore["scroll"],
    deleteByIds: mock(async () => undefined) as VectorStore["deleteByIds"],
    deleteByFilter: mock(async () => 0) as VectorStore["deleteByFilter"],
    stats: mock(async (): Promise<CollectionStats | null> => null) as VectorStore["stats"],
    isAvailable: mock(async () => true) as VectorStore["isAvailable"],
  };
}

beforeEach(() => {
  const stamp = Date.now();
  const memories: MemoryRecord[] = [
    {
      id: "uuid-mem-1",
      text: "the user prefers terse responses with no trailing summaries",
      timestamp: stamp,
      metadata: { type: "fact", source: "extracted", extractedAt: stamp } as unknown as MemoryMetadata,
    },
    {
      id: "uuid-mem-2",
      text: "project uses Bun, not Node — imports use the .js extension",
      timestamp: stamp,
      metadata: { type: "fact", source: "extracted", extractedAt: stamp } as unknown as MemoryMetadata,
    },
  ];
  setMemoryStoreForTesting(
    new MemoryStore({
      embeddings: fakeEmbeddings(),
      vectorStore: fakeVectorStore(memories),
    }),
  );
});

afterEach(() => {
  resetKnowledgeForTesting();
});

const history: ChatMessage[] = [
  { role: "system", content: "you are a coding assistant" },
  { role: "user", content: "hello" },
  { role: "assistant", content: "hi! how can I help?" },
];

describe("buildMemoryGraph payload shape", () => {
  it("memory nodes carry pointId, empty fullContent, and use the qdrant id as node id", async () => {
    const result = await buildMemoryGraph(history, 8000);

    const memoryNodes = result.nodes.filter((n) => n.type === "memory");
    expect(memoryNodes.length).toBe(2);

    for (const mem of memoryNodes) {
      expect(mem.fullContent).toBe("");
      expect(mem.pointId).toBeDefined();
      expect(mem.id).toBe(mem.pointId!);
      expect(mem.label.length).toBeGreaterThan(0);
      expect(mem.label.length).toBeLessThanOrEqual(80);
    }

    const ids = memoryNodes.map((n) => n.id).sort();
    expect(ids).toEqual(["uuid-mem-1", "uuid-mem-2"]);
  });

  it("non-memory nodes keep their inlined content", async () => {
    const result = await buildMemoryGraph(history, 8000);
    const nonMemory = result.nodes.filter((n) => n.type !== "memory");
    expect(nonMemory.length).toBeGreaterThan(0);
    for (const node of nonMemory) {
      if (node.tokens > 0) {
        expect(typeof node.fullContent).toBe("string");
      }
    }
  });
});
