import { describe, test, expect, beforeEach, mock } from "bun:test";
import { unlinkSync } from "fs";

// ---------------------------------------------------------------------------
// Test DB isolation
// ---------------------------------------------------------------------------
process.env.KNOWLEDGE_INDEX_PATH = "/tmp/test-ks-index.db";

// ---------------------------------------------------------------------------
// Mock memoryService BEFORE importing knowledgeService
// ---------------------------------------------------------------------------

let savedEntries: Array<{ content: string; metadata: Record<string, unknown> }> = [];
let deletedIds: string[] = [];
let idCounter = 0;
// Set to a call index (1-based) to make that specific save call reject
let failSaveOnCall: number | null = null;
// Set to a memory id to make delete reject for that id
let failDeleteForId: string | null = null;

mock.module("../../../services/knowledge/memoryService.js", () => ({
  memoryService: {
    save: async (entry: { content: string; metadata?: Record<string, unknown> }) => {
      idCounter++;
      if (failSaveOnCall !== null && idCounter === failSaveOnCall) {
        throw new Error(`Mock save failure on call ${idCounter}`);
      }
      const id = `mock-mem-${idCounter}`;
      savedEntries.push({ content: entry.content, metadata: entry.metadata ?? {} });
      return id;
    },
    delete: async (id: string) => {
      if (failDeleteForId !== null && id === failDeleteForId) {
        throw new Error(`Mock delete failure for ${id}`);
      }
      deletedIds.push(id);
    },
    listRecent: async (limit: number) => {
      return [
        {
          id: "list-mem-1",
          content: "auto extracted info",
          metadata: { source: "auto-extract", tags: [] },
        },
        {
          id: "list-mem-2",
          content: "user added note",
          metadata: { source: "user-request", tags: [] },
        },
        {
          id: "list-mem-3",
          content: "archived session",
          metadata: { source: "conversation", tags: ["session-archive"] },
        },
        {
          id: "list-mem-4",
          content: "knowledge chunk",
          metadata: { source: "document", tags: ["knowledge-base"] },
        },
      ].slice(0, limit);
    },
    listMemoriesOnly: async (limit: number) => {
      // Simulates Qdrant-level filtering: excludes knowledge-base and session-archive tags
      return [
        {
          id: "list-mem-1",
          content: "auto extracted info",
          metadata: { source: "auto-extract", tags: [] },
        },
        {
          id: "list-mem-2",
          content: "user added note",
          metadata: { source: "user-request", tags: [] },
        },
      ].slice(0, limit);
    },
    retrieveByIds: async (ids: string[]) => {
      return ids.map((_id, i) => ({ content: `chunk ${i}`, chunkIndex: i }));
    },
  },
}));

// Now import after mock is set up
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
  idCounter = 0;
  failSaveOnCall = null;
  failDeleteForId = null;
  closeKnowledgeIndex();
  try {
    unlinkSync("/tmp/test-ks-index.db");
  } catch {}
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
      const first = savedEntries[0];
      expect(first.metadata.documentId).toBe(result.documentId);
      expect(first.metadata.documentName).toBe("readme.md");
      expect(first.metadata.chunkIndex).toBe(0);
      expect(first.metadata.totalChunks).toBe(result.totalExpected);
      expect(typeof first.metadata.sectionTitle).toBe("string");
      expect(first.metadata.source).toBe("document");

      // Document is recorded in the index
      const docs = listDocuments();
      expect(docs).toHaveLength(1);
      expect(docs[0].documentId).toBe(result.documentId);
      expect(docs[0].documentName).toBe("readme.md");
      expect(docs[0].chunkCount).toBe(result.chunkCount);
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
      expect(savedEntries[0].metadata.conversationId).toBe("conv-abc-123");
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

    test("partial Qdrant failure: removes index entry, orphans vectors", async () => {
      const content =
        "Content to partially delete. This paragraph is long enough to form a valid chunk in the document chunker.";

      const result = await ingestDocument("partial-delete.txt", content, "document");
      expect(listDocuments()).toHaveLength(1);

      // Retrieve the memory id that will be targeted for deletion failure
      const savedId = `mock-mem-1`;
      failDeleteForId = savedId;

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

      // Should exclude session-archive tagged entries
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
