import { describe, it, expect, beforeEach, afterEach, spyOn } from "bun:test";
import { archiveConversation } from "../../services/conversationArchiver.js";
import { getSessionState, destroySessionState } from "../../services/sessionState.js";
import { memoryService } from "../../services/knowledge/memoryService.js";

describe("conversationArchiver", () => {
  const CONV_ID = "test-conv-001";

  // Capture calls to memoryService.save
  let saveCalls: Array<{ content: string; metadata: Record<string, unknown> }>;
  let saveSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    saveCalls = [];
    // Mock memoryService.save to capture calls without hitting Qdrant
    saveSpy = spyOn(memoryService, "save").mockImplementation(
      async (entry: any) => {
        saveCalls.push({
          content: entry.content,
          metadata: entry.metadata ?? {},
        });
        return `mem-${Date.now()}`;
      },
    );
  });

  afterEach(() => {
    destroySessionState(CONV_ID);
    saveSpy.mockRestore();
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
      const saved = saveCalls[0];

      // Header includes title
      expect(saved.content).toContain("## Conversation: My Deploy Session");

      // Serialized state includes recorded actions
      expect(saved.content).toContain("Deploy the application");
      expect(saved.content).toContain("write_file");

      // Metadata is correct
      expect(saved.metadata.source).toBe("conversation");
      expect(saved.metadata.conversationId).toBe(CONV_ID);
      expect(saved.metadata.tags).toEqual([
        "session-archive",
        "auto-archived",
      ]);
      expect(saved.metadata.timestamp).toBeTruthy();
    });

    it("uses generic header when no title is provided", async () => {
      const state = getSessionState(CONV_ID, "/home/user");
      state.setTask("Working on something important for the project");

      await archiveConversation(CONV_ID, undefined, { summaryTimeoutMs: 0 });

      expect(saveCalls).toHaveLength(1);
      const saved = saveCalls[0];

      expect(saved.content).toContain("## Conversation Session");
      expect(saved.content).not.toContain("## Conversation:");
    });
  });

  describe("skip conditions", () => {
    it("skips archival when session state is empty", async () => {
      // Fresh session with no actions -- serialize() returns ""
      getSessionState(CONV_ID, "/tmp");

      await archiveConversation(CONV_ID, undefined, { summaryTimeoutMs: 0 });

      // memoryService.save should not be called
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
    it("does not throw when memoryService.save rejects", async () => {
      // Override mock to simulate Qdrant being unreachable
      saveSpy.mockImplementation(async () => {
        throw new Error("Qdrant unreachable at http://127.0.0.1:19999");
      });

      const state = getSessionState(CONV_ID, "/home/user");
      state.setTask("A task with enough text to exceed the minimum threshold");
      state.recordAction("run_command", { cmd: "ls -la" }, "files", 0);

      // Should NOT throw
      await archiveConversation(CONV_ID, "Unreachable Session", { summaryTimeoutMs: 0 });
    });

    it("does not throw when memoryService.save returns a server error", async () => {
      saveSpy.mockImplementation(async () => {
        throw new Error("Memory save failed (500): Internal Server Error");
      });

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
      const saved = saveCalls[0];

      // Verify it's a valid ISO date string
      const parsed = new Date(saved.metadata.timestamp as string);
      expect(parsed.getTime()).not.toBeNaN();
    });
  });
});
