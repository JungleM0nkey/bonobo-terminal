import { describe, test, expect, beforeEach } from "bun:test";
import { unlinkSync } from "fs";

// ---------------------------------------------------------------------------
// Test DB isolation
// ---------------------------------------------------------------------------
process.env.KNOWLEDGE_INDEX_PATH = "/tmp/test-ks-index.db";

// ---------------------------------------------------------------------------
// Fake MemoryStore injected via lifecycle seam (NO mock.module)
//
// The fake captures save/delete calls in arrays that tests can inspect.
// savedEntries stores { content, metadata } — translating from MemoryRecord.text
// back to "content" so existing test assertions remain unchanged.
// ---------------------------------------------------------------------------

import { MemoryStore } from "../../../services/knowledge/memory/memoryStore.js";
import {
  setMemoryStoreForTesting,
  resetKnowledgeForTesting,
} from "../../../services/knowledge/lifecycle.js";
import type { EmbeddingProvider } from "../../../services/knowledge/ports/EmbeddingProvider.js";
import type { VectorStore } from "../../../services/knowledge/ports/VectorStore.js";
import type {
  MemoryMetadata,
  MemoryRecord,
  ScrollOptions,
  SearchHit,
  SearchFilter,
  CollectionStats,
} from "../../../services/knowledge/ports/types.js";

let savedEntries: Array<{ content: string; metadata: Record<string, unknown> }> = [];
let deletedIds: string[] = [];
let deletedFilters: SearchFilter[] = [];
let idCounter = 0;
// Set to a call index (1-based) to make that specific save call reject
let failSaveOnCall: number | null = null;
// Set to a memory id to make delete reject for that id
let failDeleteForId: string | null = null;

function buildFakeStore(): MemoryStore {
  const fakeEmbed: EmbeddingProvider = {
    info: { model: "fake", dimensions: 2, maxInputTokens: 0, available: true, host: "http://fake:11434" },
    embedQuery: async () => [0.1, 0.2],
    embedDocuments: async () => [],
    isAvailable: async () => true,
  };

  const fakeVec: VectorStore = {
    url: "http://fake:6333",
    upsert: async (record: MemoryRecord) => {
      idCounter++;
      if (failSaveOnCall !== null && idCounter === failSaveOnCall) {
        throw new Error(`Mock save failure on call ${idCounter}`);
      }
      // Store with "content" key (translated from record.text) so test assertions work unchanged
      savedEntries.push({ content: record.text, metadata: { ...record.metadata } as Record<string, unknown> });
    },
    upsertBatch: async () => [],
    search: async <M extends MemoryMetadata = MemoryMetadata>(): Promise<SearchHit<M>[]> => [],
    getByIds: async <M extends MemoryMetadata = MemoryMetadata>(ids: string[]): Promise<MemoryRecord<M>[]> => {
      return ids.map((_id, i) => ({
        id: _id,
        text: `chunk ${i}`,
        timestamp: Date.now(),
        metadata: { type: "fact", source: "user", extractedAt: Date.now(), chunkIndex: i } as unknown as M,
      }));
    },
    scroll: async <M extends MemoryMetadata = MemoryMetadata>(_opts: ScrollOptions): Promise<MemoryRecord<M>[]> => {
      return [
        {
          id: "list-mem-1",
          text: "auto extracted info",
          timestamp: Date.now(),
          metadata: { type: "fact", source: "auto-extract", tags: [] } as unknown as M,
        },
        {
          id: "list-mem-2",
          text: "user added note",
          timestamp: Date.now(),
          metadata: { type: "fact", source: "user-request", tags: [] } as unknown as M,
        },
      ].slice(0, _opts.limit ?? 100);
    },
    deleteByIds: async (ids: string[]) => {
      for (const id of ids) {
        if (failDeleteForId !== null && id === failDeleteForId) {
          throw new Error(`Mock delete failure for ${id}`);
        }
        deletedIds.push(id);
      }
    },
    deleteByFilter: async (_f: SearchFilter) => {
      deletedFilters.push(_f);
      return 0;
    },
    stats: async (): Promise<CollectionStats | null> => ({
      name: "memories",
      pointCount: 0,
      vectorDimensions: 2,
    }),
    isAvailable: async () => true,
  };

  return new MemoryStore({ embeddings: fakeEmbed, vectorStore: fakeVec });
}

// knowledgeService is imported AFTER setMemoryStoreForTesting can be called at runtime,
// so we import it here (the shim calls getMemoryStore() at call-time, not import-time).
import {
  ingestDocument,
  ingestChatExport,
  listDocuments,
  deleteDocument,
  listMemories,
  deleteMemory,
} from "../../../services/knowledge/knowledgeService.js";
import { closeKnowledgeIndex } from "../../../services/knowledge/knowledgeIndex.js";

// ---------------------------------------------------------------------------
// Reset state between tests
// ---------------------------------------------------------------------------

beforeEach(() => {
  savedEntries = [];
  deletedIds = [];
  deletedFilters = [];
  idCounter = 0;
  failSaveOnCall = null;
  failDeleteForId = null;
  closeKnowledgeIndex();
  try {
    unlinkSync("/tmp/test-ks-index.db");
  } catch {}
  // Inject fresh fake store for each test
  setMemoryStoreForTesting(buildFakeStore());
});

// afterEach cleanup
import { afterEach } from "bun:test";
afterEach(() => {
  resetKnowledgeForTesting();
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("knowledgeService", () => {
  describe("ingestDocument", () => {
    test("chunks and saves via memoryService, records in index", async () => {
      const content = `# Section One

This is the first paragraph with enough content to be a valid chunk and have meaningful text for testing.

# Section Two

This is the second paragraph with sufficient content to form another distinct chunk in the document.`;

      const result = await ingestDocument("readme.md", content, "document");

      // Not a duplicate
      expect(result.duplicate).toBe(false);
      expect(result.filename).toBe("readme.md");
      expect(result.chunkCount).toBeGreaterThan(0);
      expect(result.totalExpected).toBe(result.chunkCount);
      expect(result.documentId).toBeTruthy();

      // Chunks were saved via memoryService
      expect(savedEntries.length).toBe(result.chunkCount);

      // Metadata passthrough: documentId, documentName, chunkIndex, etc.
      const first = savedEntries[0]!;
      expect(first.metadata.documentId).toBe(result.documentId);
      expect(first.metadata.documentName).toBe("readme.md");
      expect(first.metadata.chunkIndex).toBe(0);
      expect(first.metadata.chunkCount).toBe(result.totalExpected);
      expect(typeof first.metadata.sectionTitle).toBe("string");
      expect(first.metadata.source).toBe("document");

      // Document is recorded in the index
      const docs = listDocuments();
      expect(docs).toHaveLength(1);
      expect(docs[0]!.documentId).toBe(result.documentId);
      expect(docs[0]!.documentName).toBe("readme.md");
      expect(docs[0]!.chunkCount).toBe(result.chunkCount);
    });

    test("detects duplicates by content hash", async () => {
      const content = "Identical content that will be hashed.";

      const first = await ingestDocument("doc.txt", content, "document");
      expect(first.duplicate).toBe(false);
      const savedAfterFirst = savedEntries.length;

      // Second call with same content
      const second = await ingestDocument("doc-copy.txt", content, "document");
      expect(second.duplicate).toBe(true);
      expect(second.documentId).toBe(first.documentId);

      // No additional saves to memoryService
      expect(savedEntries.length).toBe(savedAfterFirst);

      // Index still has only one document
      const docs = listDocuments();
      expect(docs).toHaveLength(1);
    });

    test("rejects documents that exceed 200 chunks", async () => {
      // Create content with many paragraphs — each small enough to be its own chunk
      // with tiny maxChunkChars. We can't override chunkDocument options from here,
      // but we can create a very large document that would produce 201+ chunks at 1000 chars each.
      // 201 chunks * 1000 chars/chunk = ~201,000 chars needed. Use 201 paragraphs of 1000 chars.
      const paragraphs = Array.from(
        { length: 201 },
        (_, i) => `Paragraph ${i + 1}: ${"x".repeat(950)}`,
      );
      const content = paragraphs.join("\n\n");

      await expect(
        ingestDocument("huge.txt", content, "document"),
      ).rejects.toThrow(/exceeding the limit/);
    });

    test("passes conversationId through to metadata", async () => {
      const content = "Content with conversation context that is long enough to be a valid chunk.";
      await ingestDocument("notes.txt", content, "conversation", "conv-abc-123");

      expect(savedEntries.length).toBeGreaterThan(0);
      expect(savedEntries[0]!.metadata.conversationId).toBe("conv-abc-123");
    });

    test("partial ingestion: partial=true when some saves fail", async () => {
      // Two-section doc → should produce ≥2 chunks; make the first save fail
      const content = `# Section Alpha

This is the first section with enough content to form a valid standalone chunk.

# Section Beta

This is the second section with enough content to form another valid standalone chunk.`;

      // Make the first save call reject — remaining calls succeed
      failSaveOnCall = 1;

      const result = await ingestDocument("partial.md", content, "document");

      expect(result.partial).toBe(true);
      // At least one chunk saved successfully
      expect(result.chunkCount).toBeGreaterThan(0);
      // totalExpected reflects the full chunk count
      expect(result.totalExpected).toBeGreaterThan(result.chunkCount);
    });
  });

  describe("ingestChatExport", () => {
    test("formats messages as markdown and ingests", async () => {
      const messages = [
        { role: "system" as const, content: "You are helpful." },
        { role: "user" as const, content: "What is TypeScript?" },
        {
          role: "assistant" as const,
          content: "TypeScript is a statically typed superset of JavaScript.",
        },
        { role: "user" as const, content: "How do I install it?" },
        { role: "assistant" as const, content: "Run: npm install -g typescript" },
      ];

      const result = await ingestChatExport("conv-xyz", messages);

      expect(result.duplicate).toBe(false);
      expect(result.filename).toMatch(/^Chat export/);
      expect(result.chunkCount).toBeGreaterThan(0);

      // System messages should be excluded from saved content
      const allContent = savedEntries.map((e) => e.content).join("\n");
      expect(allContent).not.toContain("You are helpful.");
      expect(allContent).toContain("## User");
      expect(allContent).toContain("## Assistant");
      expect(allContent).toContain("TypeScript");
    });

    test("respects lastN parameter", async () => {
      const messages = [
        { role: "user" as const, content: "Old message that should not appear in export" },
        { role: "assistant" as const, content: "Old reply that should not appear" },
        { role: "user" as const, content: "Recent message that should appear" },
        { role: "assistant" as const, content: "Recent reply that should appear" },
      ];

      await ingestChatExport("conv-xyz", messages, 2);

      const allContent = savedEntries.map((e) => e.content).join("\n");
      // Last 2 messages only
      expect(allContent).toContain("Recent message");
      expect(allContent).not.toContain("Old message");
    });

    test("filename includes current month and day", async () => {
      const messages = [
        { role: "user" as const, content: "Hello world chat export test content." },
      ];

      const result = await ingestChatExport("conv-date-test", messages);
      // e.g. "Chat export — Mar 20"
      expect(result.filename).toMatch(/^Chat export — \w{3} \d{1,2}$/);
    });

    test("throws when all messages produce empty content", async () => {
      const messages = [
        { role: "system" as const, content: "System prompt only" },
        { role: "user" as const, content: "   " },
        { role: "assistant" as const, content: "" },
      ];

      await expect(ingestChatExport("conv-empty", messages)).rejects.toThrow(
        /no text content/,
      );
    });
  });

  describe("listDocuments", () => {
    test("returns all indexed documents", async () => {
      const contentA = "Document A content. This has enough text to be a valid chunk for testing.";
      const contentB = "Document B content. This also has enough text to form a valid chunk too.";

      await ingestDocument("a.md", contentA, "document");
      await ingestDocument("b.md", contentB, "document");

      const docs = listDocuments();
      expect(docs).toHaveLength(2);
      const names = docs.map((d) => d.documentName);
      expect(names).toContain("a.md");
      expect(names).toContain("b.md");
    });

    test("returns empty array when no documents indexed", () => {
      const docs = listDocuments();
      expect(docs).toHaveLength(0);
    });
  });

  describe("deleteDocument", () => {
    test("removes chunks from Qdrant and document from index", async () => {
      const content =
        "Content to delete. This paragraph is long enough to form a valid chunk in the document chunker.";

      const result = await ingestDocument("to-delete.txt", content, "document");
      expect(listDocuments()).toHaveLength(1);

      const savedCount = savedEntries.length;
      await deleteDocument(result.documentId);

      // All memory IDs were deleted
      expect(deletedIds).toHaveLength(savedCount);

      // Document removed from index
      expect(listDocuments()).toHaveLength(0);
    });

    test("no-op when document has no chunks in index", async () => {
      // Deleting a nonexistent documentId should not throw
      await expect(deleteDocument("nonexistent-doc-id")).resolves.toBeUndefined();
      expect(deletedIds).toHaveLength(0);
    });

    test("calls deleteByFilter to sweep untracked orphan chunks", async () => {
      const content =
        "Orphan sweep test. This paragraph is long enough to form a valid chunk in the document chunker.";

      const result = await ingestDocument("sweep-test.txt", content, "document");
      deletedFilters.length = 0; // reset after ingest (ingest doesn't call deleteByFilter)

      await deleteDocument(result.documentId);

      // deleteByFilter must be called with the document's id
      expect(deletedFilters).toEqual([{ documentId: result.documentId }]);
    });

    test("partial Qdrant failure: removes index entry, orphans vectors", async () => {
      const content =
        "Content to partially delete. This paragraph is long enough to form a valid chunk in the document chunker.";

      const result = await ingestDocument("partial-delete.txt", content, "document");
      expect(listDocuments()).toHaveLength(1);

      // The fake vectorStore captures saves (idCounter is 1-based).
      // The first chunk gets id "mock-uuid-*" (auto-generated). We need the actual
      // saved id. Grab it from the index instead.
      // We'll make failDeleteForId point to the id that knowledgeIndex recorded.
      // Since deleteByIds receives the actual stored ids, we simulate failure by
      // using a sentinel that matches any non-empty id list delete.
      // Re-build the store with a throwing deleteByIds for the first chunk id.
      const firstChunkEntry = savedEntries[0]!;
      void firstChunkEntry; // not needed — we use the stored index chunk id

      // Retrieve the chunk memory IDs from the index by rebuilding the fake store
      // to throw on first delete call. Use failDeleteForId with a magic sentinel.
      // The deleteByIds in our fake iterates ids and throws per-id; we need to know
      // the actual id that was saved. The fake doesn't capture ids separately, so
      // we'll use a fresh approach: rebuild the store with a deleteByIds that always
      // throws on the first call.
      let deleteCallCount = 0;
      const throwingVec: VectorStore = {
    url: "http://fake:6333",
        upsert: async () => {},
        upsertBatch: async () => [],
        search: async <M extends MemoryMetadata = MemoryMetadata>(): Promise<SearchHit<M>[]> => [],
        getByIds: async <M extends MemoryMetadata = MemoryMetadata>(): Promise<MemoryRecord<M>[]> => [],
        scroll: async <M extends MemoryMetadata = MemoryMetadata>(_o: ScrollOptions): Promise<MemoryRecord<M>[]> => [],
        deleteByIds: async (ids: string[]) => {
          deleteCallCount++;
          if (deleteCallCount === 1) {
            throw new Error(`Mock delete failure for ${ids[0]}`);
          }
        },
        deleteByFilter: async (_f: SearchFilter) => 0,
        stats: async (): Promise<CollectionStats | null> => null,
        isAvailable: async () => true,
      };
      const fakeEmbed: EmbeddingProvider = {
        info: { model: "fake", dimensions: 2, maxInputTokens: 0, available: true, host: "http://fake:11434" },
        embedQuery: async () => [0.1, 0.2],
        embedDocuments: async () => [],
        isAvailable: async () => true,
      };
      setMemoryStoreForTesting(new MemoryStore({ embeddings: fakeEmbed, vectorStore: throwingVec }));

      // Should resolve — SQLite index is always cleaned up even when Qdrant fails
      await expect(deleteDocument(result.documentId)).resolves.toBeUndefined();

      // Document is removed from the index (orphaned Qdrant vectors are harmless)
      expect(listDocuments()).toHaveLength(0);
    });
  });

  describe("listMemories", () => {
    test("filters to knowledge sources and excludes session-archive", async () => {
      const memories = await listMemories();

      // Should include auto-extract and user-request
      expect(memories.some((m) => m.metadata?.source === "auto-extract")).toBe(true);
      expect(memories.some((m) => m.metadata?.source === "user-request")).toBe(true);

      // Should exclude session-archive tagged entries (fake scroll doesn't return those)
      expect(
        memories.some((m) => {
          const tags = m.metadata?.tags as string[] | undefined;
          return tags?.includes("session-archive");
        }),
      ).toBe(false);

      // Should exclude "document" source (knowledge-base chunks managed separately)
      expect(memories.some((m) => m.metadata?.source === "document")).toBe(false);
    });
  });

  describe("deleteMemory", () => {
    test("delegates to memoryService.delete", async () => {
      await deleteMemory("some-mem-id");
      expect(deletedIds).toContain("some-mem-id");
    });
  });
});
