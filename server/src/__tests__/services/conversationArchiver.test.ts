import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { archiveConversation } from "../../services/conversationArchiver.js";
import { getSessionState, destroySessionState } from "../../services/sessionState.js";
import { MemoryStore } from "../../services/knowledge/memory/memoryStore.js";
import {
  setMemoryStoreForTesting,
  resetKnowledgeForTesting,
} from "../../services/knowledge/lifecycle.js";
import type { EmbeddingProvider } from "../../services/knowledge/ports/EmbeddingProvider.js";
import type { VectorStore } from "../../services/knowledge/ports/VectorStore.js";
import type {
  MemoryMetadata,
  MemoryRecord,
  ScrollOptions,
  SearchHit,
  SearchFilter,
  CollectionStats,
} from "../../services/knowledge/ports/types.js";

describe("conversationArchiver", () => {
  const CONV_ID = "test-conv-001";

  // Capture calls to MemoryStore.save
  let saveCalls: Array<{ content: string; metadata: Record<string, unknown> }>;

  function buildFakeStore(): MemoryStore {
    saveCalls = [];

    const fakeEmbed: EmbeddingProvider = {
      info: { model: "fake", dimensions: 2, maxInputTokens: 0, available: true, host: "http://fake:11434" },
      embedQuery: async () => [0.1, 0.2],
      embedDocuments: async () => [],
      isAvailable: async () => true,
    };

    const fakeVec: VectorStore = {
    url: "http://fake:6333",
      upsert: async (record: MemoryRecord) => {
        saveCalls.push({
          content: record.text,
          metadata: { ...record.metadata } as Record<string, unknown>,
        });
      },
      upsertBatch: async () => [],
      search: async <M extends MemoryMetadata = MemoryMetadata>(): Promise<SearchHit<M>[]> => [],
      getByIds: async <M extends MemoryMetadata = MemoryMetadata>(): Promise<MemoryRecord<M>[]> => [],
      scroll: async <M extends MemoryMetadata = MemoryMetadata>(_opts: ScrollOptions): Promise<MemoryRecord<M>[]> => [],
      deleteByIds: async () => {},
      deleteByFilter: async (_f: SearchFilter) => 0,
      stats: async (): Promise<CollectionStats | null> => null,
      isAvailable: async () => true,
    };

    return new MemoryStore({ embeddings: fakeEmbed, vectorStore: fakeVec });
  }

  beforeEach(() => {
    saveCalls = [];
    setMemoryStoreForTesting(buildFakeStore());
  });

  afterEach(() => {
    destroySessionState(CONV_ID);
    resetKnowledgeForTesting();
  });

  describe("content formatting", () => {
    it("builds archive content with title header and serialized state", async () => {
      // Build up meaningful session state
      const state = getSessionState(CONV_ID, "/home/user");
      state.setTask("Deploy the application");
      state.recordAction("run_command", { cmd: "git status" }, "clean", 0);
      state.recordAction(
        "write_file",
        { path: "/home/user/app.ts" },
        "ok",
        0,
      );

      await archiveConversation(CONV_ID, "My Deploy Session", { summaryTimeoutMs: 0 });

      expect(saveCalls).toHaveLength(1);
      const saved = saveCalls[0]!;

      // Header includes title
      expect(saved.content).toContain("## Conversation: My Deploy Session");

      // Serialized state includes recorded actions
      expect(saved.content).toContain("Deploy the application");
      expect(saved.content).toContain("write_file");

      // Metadata is correct
      expect(saved.metadata.type).toBe("conversationArchive");
      expect(saved.metadata.conversationId).toBe(CONV_ID);
      expect(saved.metadata.tags).toEqual([
        "session-archive",
        "auto-archived",
      ]);
      expect(saved.metadata.archivedAt).toBeTruthy();
      expect(Array.isArray(saved.metadata.messageRange)).toBe(true);
    });

    it("uses generic header when no title is provided", async () => {
      const state = getSessionState(CONV_ID, "/home/user");
      state.setTask("Working on something important for the project");

      await archiveConversation(CONV_ID, undefined, { summaryTimeoutMs: 0 });

      expect(saveCalls).toHaveLength(1);
      const saved = saveCalls[0]!;

      expect(saved.content).toContain("## Conversation Session");
      expect(saved.content).not.toContain("## Conversation:");
    });
  });

  describe("skip conditions", () => {
    it("skips archival when session state is empty", async () => {
      // Fresh session with no actions -- serialize() returns ""
      getSessionState(CONV_ID, "/tmp");

      await archiveConversation(CONV_ID, undefined, { summaryTimeoutMs: 0 });

      // MemoryStore.save should not be called
      expect(saveCalls).toHaveLength(0);
    });

    it("skips archival when serialized state is very short", async () => {
      // Set a tiny task name that produces < 20 chars when serialized
      const state = getSessionState(CONV_ID, "/tmp");
      state.setTask("x");

      await archiveConversation(CONV_ID, undefined, { summaryTimeoutMs: 0 });

      // "Current task: x" is 15 chars -- should be skipped
      expect(saveCalls).toHaveLength(0);
    });
  });

  describe("graceful degradation", () => {
    it("does not throw when MemoryStore.save rejects", async () => {
      // Inject a store whose upsert throws
      const throwingVec: VectorStore = {
    url: "http://fake:6333",
        upsert: async () => { throw new Error("Qdrant unreachable at http://127.0.0.1:19999"); },
        upsertBatch: async () => [],
        search: async <M extends MemoryMetadata = MemoryMetadata>(): Promise<SearchHit<M>[]> => [],
        getByIds: async <M extends MemoryMetadata = MemoryMetadata>(): Promise<MemoryRecord<M>[]> => [],
        scroll: async <M extends MemoryMetadata = MemoryMetadata>(_opts: ScrollOptions): Promise<MemoryRecord<M>[]> => [],
        deleteByIds: async () => {},
        deleteByFilter: async (_f: SearchFilter) => 0,
        stats: async (): Promise<CollectionStats | null> => null,
        isAvailable: async () => false,
      };
      const throwingEmbed: EmbeddingProvider = {
        info: { model: "fake", dimensions: 2, maxInputTokens: 0, available: true, host: "http://fake:11434" },
        embedQuery: async () => [0.1, 0.2],
        embedDocuments: async () => [],
        isAvailable: async () => true,
      };
      setMemoryStoreForTesting(new MemoryStore({ embeddings: throwingEmbed, vectorStore: throwingVec }));

      const state = getSessionState(CONV_ID, "/home/user");
      state.setTask("A task with enough text to exceed the minimum threshold");
      state.recordAction("run_command", { cmd: "ls -la" }, "files", 0);

      // Should NOT throw
      await archiveConversation(CONV_ID, "Unreachable Session", { summaryTimeoutMs: 0 });
    });

    it("does not throw when MemoryStore.save returns a server error", async () => {
      const errorVec: VectorStore = {
    url: "http://fake:6333",
        upsert: async () => { throw new Error("Memory save failed (500): Internal Server Error"); },
        upsertBatch: async () => [],
        search: async <M extends MemoryMetadata = MemoryMetadata>(): Promise<SearchHit<M>[]> => [],
        getByIds: async <M extends MemoryMetadata = MemoryMetadata>(): Promise<MemoryRecord<M>[]> => [],
        scroll: async <M extends MemoryMetadata = MemoryMetadata>(_opts: ScrollOptions): Promise<MemoryRecord<M>[]> => [],
        deleteByIds: async () => {},
        deleteByFilter: async (_f: SearchFilter) => 0,
        stats: async (): Promise<CollectionStats | null> => null,
        isAvailable: async () => false,
      };
      const fakeEmbed: EmbeddingProvider = {
        info: { model: "fake", dimensions: 2, maxInputTokens: 0, available: true, host: "http://fake:11434" },
        embedQuery: async () => [0.1, 0.2],
        embedDocuments: async () => [],
        isAvailable: async () => true,
      };
      setMemoryStoreForTesting(new MemoryStore({ embeddings: fakeEmbed, vectorStore: errorVec }));

      const state = getSessionState(CONV_ID, "/home/user");
      state.setTask("A task with enough text to exceed the minimum threshold");
      state.recordAction("run_command", { cmd: "ls -la" }, "files", 0);

      // Should NOT throw
      await archiveConversation(CONV_ID, "Error Session", { summaryTimeoutMs: 0 });
    });
  });

  describe("metadata", () => {
    it("includes a valid ISO timestamp in metadata", async () => {
      const state = getSessionState(CONV_ID, "/home/user");
      state.setTask("Timestamp validation task with enough content here");

      await archiveConversation(CONV_ID, "Timestamp Test", { summaryTimeoutMs: 0 });

      expect(saveCalls).toHaveLength(1);
      const saved = saveCalls[0]!;

      // Verify it's a valid ISO date string
      const parsed = new Date(saved.metadata.timestamp as string);
      expect(parsed.getTime()).not.toBeNaN();
    });
  });
});
