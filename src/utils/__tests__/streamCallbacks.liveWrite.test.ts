/**
 * Integration test: simulate an SSE stream of tool_call_delta + tool_calls +
 * tool_result events for a `write_file` call, and assert that the
 * liveWriteStore accumulates the partial and finalizes with the right status.
 */

import { describe, it, expect, beforeEach, mock } from "bun:test";
import type { ProjectScript, ProjectSummary } from "../../services/projectApi";

// ---------------------------------------------------------------------------
// Mocks (must run before imports of code under test)
// ---------------------------------------------------------------------------

mock.module("../../services/projectApi", () => ({
  fetchProjectScripts: async (_id: string) => mockScripts,
}));

mock.module("../../services/storageService", () => ({
  storageService: { saveMessage: () => {} },
}));

mock.module("../../services/api", () => ({
  apiFetch: async () => ({ ok: false }),
  getAuthToken: () => "",
  setAuthToken: () => {},
  fetchJson: async () => null,
  fetchJsonValidated: async () => null,
  wsUrl: (p: string) => p,
}));

mock.module("@bonobo/ui", () => ({
  extractSources: () => [],
}));

// ---------------------------------------------------------------------------
// Imports
// ---------------------------------------------------------------------------

const { createStreamCallbacks } = await import("../streamCallbacks");
const { useLiveWriteStore, __resetLiveWriteStoreForTests } = await import(
  "../../stores/liveWriteStore"
);
const { useProjectScriptsStore, __resetProjectScriptsStoreForTests } = await import(
  "../../stores/projectScriptsStore"
);
const { useProjectStore } = await import("../../stores/projectStore");
const { useConversationStore } = await import("../../stores/conversationStore");
const { useUIStore } = await import("../../stores/uiStore");

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

let mockScripts: ProjectScript[] = [];

function seedProject(): void {
  const project: ProjectSummary = {
    id: "p1",
    name: "demo",
    cwd: "/home/u/app",
    description: null,
    tags: [],
    autoDetected: false,
    createdAt: 0,
    updatedAt: 0,
    fileCount: 0,
    scriptCount: 0,
    conversationCount: 0,
    languageCounts: {},
  };
  useProjectStore.setState({ projects: [project] });

  mockScripts = [
    {
      id: "script-build",
      projectId: "p1",
      name: "scripts/build.ts",
      content: "",
      language: "typescript",
      lastRunAt: null,
      lastExitCode: null,
      createdAt: 1,
      conversationId: null,
    },
  ];
}

function seedConversation(): void {
  // Add a conversation in the conversation store with projectId=p1 and an
  // assistant placeholder ready for tool calls.
  useConversationStore.setState({
    conversations: new Map([
      [
        "conv-1",
        {
          id: "conv-1",
          title: "demo",
          projectId: "p1",
          planMode: false,
          messages: [
            {
              id: "msg-user",
              role: "user",
              content: "go",
              timestamp: 0,
            },
            {
              id: "msg-assistant",
              role: "assistant",
              content: "",
              timestamp: 0,
              inlineToolCalls: [],
            },
          ],
          createdAt: 0,
          updatedAt: 0,
        } as unknown as ReturnType<typeof useConversationStore.getState>["conversations"] extends Map<infer _K, infer V> ? V : never,
      ],
    ]),
    activeConversationId: "conv-1",
    conversationsLoaded: true,
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("streamCallbacks live-write flow", () => {
  beforeEach(async () => {
    __resetLiveWriteStoreForTests();
    __resetProjectScriptsStoreForTests();
    seedProject();
    seedConversation();
    await useProjectScriptsStore.getState().loadForProject("p1");
    useUIStore.setState({ projectEditorTarget: null, editorDirty: null, liveWritePreemptRequest: null });
  });

  it("binds a write_file call to the matching scriptId and accumulates partials", () => {
    const state = makeState();
    const cb = createStreamCallbacks({
      conversationId: "conv-1",
      streamStart: 0,
      state,
      abortControllers: new Map(),
    });

    // Delta arrives before the tool_calls event.
    cb.onToolCallArgDelta({
      tool_call_id: "tc-1",
      name: "write_file",
      arg: "content",
      partial: "console.log(",
    });
    // No entry yet — binding hasn't happened.
    expect(useLiveWriteStore.getState().entries.has("tc-1")).toBe(false);

    cb.onToolCalls([
      {
        id: "tc-1",
        name: "write_file",
        arguments: { path: "/home/u/app/scripts/build.ts", content: "console.log('hi');" },
      },
    ]);

    // The editor target was set in live-write mode.
    const target = useUIStore.getState().projectEditorTarget;
    expect(target?.projectId).toBe("p1");
    expect(target?.scriptId).toBe("script-build");
    expect(target?.mode).toBe("live-write");
    expect(target?.toolCallId).toBe("tc-1");

    // Live-write entry was committed with the buffered partial.
    const entry = useLiveWriteStore.getState().entries.get("tc-1");
    expect(entry).toBeDefined();
    expect(entry?.status).toBe("writing");
    expect(entry?.partial).toBe("console.log(");

    // A later delta is now streamed directly to the store.
    cb.onToolCallArgDelta({
      tool_call_id: "tc-1",
      name: "write_file",
      arg: "content",
      partial: "console.log('hi');",
    });
    expect(useLiveWriteStore.getState().entries.get("tc-1")?.partial).toBe(
      "console.log('hi');",
    );
  });

  it("finalizes the entry with `done` on a successful tool_result", () => {
    const state = makeState();
    const cb = createStreamCallbacks({
      conversationId: "conv-1",
      streamStart: 0,
      state,
      abortControllers: new Map(),
    });
    cb.onToolCalls([
      {
        id: "tc-1",
        name: "write_file",
        arguments: { path: "/home/u/app/scripts/build.ts", content: "x" },
      },
    ]);
    cb.onToolResult({
      tool_call_id: "tc-1",
      result: { content: "ok", status: "ok", toolCallId: "tc-1" },
    });
    expect(useLiveWriteStore.getState().entries.get("tc-1")?.status).toBe("done");
  });

  it("finalizes with `error` on an errored tool_result", () => {
    const state = makeState();
    const cb = createStreamCallbacks({
      conversationId: "conv-1",
      streamStart: 0,
      state,
      abortControllers: new Map(),
    });
    cb.onToolCalls([
      {
        id: "tc-1",
        name: "write_file",
        arguments: { path: "/home/u/app/scripts/build.ts", content: "x" },
      },
    ]);
    cb.onToolResult({
      tool_call_id: "tc-1",
      result: { content: "ENOENT", status: "error", toolCallId: "tc-1" },
    });
    expect(useLiveWriteStore.getState().entries.get("tc-1")?.status).toBe("error");
  });

  it("ignores write_file calls when the path is not in the script index", () => {
    const state = makeState();
    const cb = createStreamCallbacks({
      conversationId: "conv-1",
      streamStart: 0,
      state,
      abortControllers: new Map(),
    });
    cb.onToolCalls([
      {
        id: "tc-1",
        name: "write_file",
        arguments: { path: "/home/u/app/unknown.ts", content: "x" },
      },
    ]);
    expect(useLiveWriteStore.getState().entries.size).toBe(0);
    expect(useUIStore.getState().projectEditorTarget).toBeNull();
  });

  it("ignores write_file calls when the conversation has no projectId", () => {
    useConversationStore.setState((s) => {
      const next = new Map(s.conversations);
      const conv = next.get("conv-1")!;
      next.set("conv-1", { ...conv, projectId: undefined } as typeof conv);
      return { conversations: next };
    });
    const state = makeState();
    const cb = createStreamCallbacks({
      conversationId: "conv-1",
      streamStart: 0,
      state,
      abortControllers: new Map(),
    });
    cb.onToolCalls([
      {
        id: "tc-1",
        name: "write_file",
        arguments: { path: "/home/u/app/scripts/build.ts", content: "x" },
      },
    ]);
    expect(useLiveWriteStore.getState().entries.size).toBe(0);
    expect(useUIStore.getState().projectEditorTarget).toBeNull();
  });
});

function makeState() {
  return {
    accumulated: "",
    accumulatedThinking: "",
    contentDirty: false,
    thinkingDirty: false,
    flushTimerId: null,
    pendingToolCalls: new Map<string, string>(),
    toolRound: 0,
  };
}
