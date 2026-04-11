import { describe, test, expect, beforeEach } from "bun:test";
import { unlinkSync } from "fs";
import {
  indexDocument,
  listIndexedDocuments,
  getChunkMemoryIds,
  removeDocument,
  findByContentHash,
  getDocumentContent,
  closeKnowledgeIndex,
} from "../../../services/knowledge/knowledgeIndex.js";

// Use a test-only DB path
process.env.KNOWLEDGE_INDEX_PATH = "/tmp/test-knowledge-index.db";

beforeEach(() => {
  closeKnowledgeIndex();
  try { unlinkSync("/tmp/test-knowledge-index.db"); } catch {}
});

describe("knowledgeIndex", () => {
  test("indexDocument stores and retrieves document", () => {
    indexDocument({
      documentId: "doc-1",
      documentName: "readme.md",
      source: "document",
      chunkCount: 3,
      contentHash: "abc123",
      memoryIds: ["mem-a", "mem-b", "mem-c"],
      content: "# Readme\n\nSome content here.",
      fileSize: 28,
    });

    const docs = listIndexedDocuments();
    expect(docs).toHaveLength(1);
    expect(docs[0].documentId).toBe("doc-1");
    expect(docs[0].documentName).toBe("readme.md");
    expect(docs[0].chunkCount).toBe(3);
    expect(docs[0].fileSize).toBe(28);
  });

  test("getChunkMemoryIds returns correct IDs", () => {
    indexDocument({
      documentId: "doc-2",
      documentName: "test.txt",
      source: "document",
      chunkCount: 2,
      contentHash: "def456",
      memoryIds: ["mem-x", "mem-y"],
      content: "Test file content.",
      fileSize: 18,
    });

    const ids = getChunkMemoryIds("doc-2");
    expect(ids).toEqual(["mem-x", "mem-y"]);
  });

  test("removeDocument clears both tables", () => {
    indexDocument({
      documentId: "doc-3",
      documentName: "temp.md",
      source: "chat-export",
      chunkCount: 1,
      contentHash: "ghi789",
      memoryIds: ["mem-z"],
      content: "Temporary content.",
      fileSize: 18,
    });

    removeDocument("doc-3");
    expect(listIndexedDocuments()).toHaveLength(0);
    expect(getChunkMemoryIds("doc-3")).toEqual([]);
  });

  test("findByContentHash detects duplicates", () => {
    indexDocument({
      documentId: "doc-4",
      documentName: "dupe.md",
      source: "document",
      chunkCount: 5,
      contentHash: "hash-same",
      memoryIds: ["m1", "m2", "m3", "m4", "m5"],
      content: "# Duplicate\n\nThis content will be duplicated.",
      fileSize: 43,
    });

    const found = findByContentHash("hash-same");
    expect(found).not.toBeNull();
    expect(found!.documentId).toBe("doc-4");

    expect(findByContentHash("hash-different")).toBeNull();
  });

  test("getChunkMemoryIds returns empty for unknown doc", () => {
    expect(getChunkMemoryIds("nonexistent")).toEqual([]);
  });

  test("getDocumentContent returns stored content", () => {
    indexDocument({
      documentId: "doc-content-1",
      documentName: "sample.md",
      source: "document",
      chunkCount: 1,
      contentHash: "content-hash-1",
      memoryIds: ["mem-c1"],
      content: "# Sample\n\nFull document content here.",
      fileSize: 36,
    });

    const result = getDocumentContent("doc-content-1");
    expect(result).not.toBeNull();
    expect(result!.content).toBe("# Sample\n\nFull document content here.");
    expect(result!.documentName).toBe("sample.md");
  });

  test("getDocumentContent returns null for unknown doc", () => {
    expect(getDocumentContent("nonexistent")).toBeNull();
  });
});
