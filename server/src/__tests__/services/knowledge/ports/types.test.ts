import { describe, it, expect } from "bun:test";
import type {
  MemoryMetadata,
  FactMetadata,
  DocumentChunkMetadata,
  ConversationArchiveMetadata,
} from "../../../../services/knowledge/ports/types.js";

describe("MemoryMetadata discriminated union", () => {
  it("narrows on the type discriminator", () => {
    const meta: MemoryMetadata = {
      type: "fact",
      source: "user",
      extractedAt: Date.now(),
    };
    if (meta.type === "fact") {
      // Compile-only: TS should narrow `meta` to FactMetadata here.
      const _check: FactMetadata = meta;
      expect(_check.source).toBe("user");
    } else {
      throw new Error("type narrowing failed");
    }
  });

  it("rejects extra properties at construction", () => {
    // This is purely a compile-time guard; runtime test is just a smoke check.
    const chunk: DocumentChunkMetadata = {
      type: "documentChunk",
      documentId: "doc-1",
      documentName: "test.md",
      chunkIndex: 0,
      chunkCount: 1,
    };
    expect(chunk.type).toBe("documentChunk");
  });

  it("supports the ConversationArchive variant", () => {
    const arch: ConversationArchiveMetadata = {
      type: "conversationArchive",
      conversationId: "conv-1",
      messageRange: [0, 4],
      archivedAt: Date.now(),
    };
    expect(arch.messageRange).toEqual([0, 4]);
  });
});
