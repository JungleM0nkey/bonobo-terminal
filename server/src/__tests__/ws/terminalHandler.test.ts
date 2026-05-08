import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";
import type { ServerWebSocket } from "bun";
import { ptyManager, GLOBAL_SESSION_KEY } from "../../services/ptyManager.js";
import {
  handleTerminalOpen,
  handleTerminalClose,
  _getGlobalRefCountForTest,
  type TerminalWSData,
} from "../../ws/terminalHandler.js";

mock.module("../../services/conversationArchiver.js", () => ({
  archiveConversation: async () => {},
}));

/** Minimal ServerWebSocket stub — just the shape the handler reads from. */
function stubWs(convId: string): ServerWebSocket<TerminalWSData> {
  return {
    data: { convId },
    send: () => {},
  } as unknown as ServerWebSocket<TerminalWSData>;
}

describe("terminalHandler global session refcount", () => {
  // Pre-create the global PTY via the test stub so handleTerminalOpen reuses
  // it instead of spawning a real shell.
  beforeEach(() => {
    if (!ptyManager.getSession(GLOBAL_SESSION_KEY)) {
      ptyManager._createSessionForTest(GLOBAL_SESSION_KEY);
    }
  });

  afterEach(() => {
    ptyManager.destroySession(GLOBAL_SESSION_KEY);
  });

  it("first close with refcount=1 destroys the global PTY", () => {
    const ws = stubWs(GLOBAL_SESSION_KEY);
    handleTerminalOpen(ws);
    expect(_getGlobalRefCountForTest()).toBeGreaterThanOrEqual(1);
    handleTerminalClose(ws);
    expect(ptyManager.getSession(GLOBAL_SESSION_KEY)).toBeNull();
  });

  it("two opens, one close: PTY persists for the second tab", () => {
    const wsA = stubWs(GLOBAL_SESSION_KEY);
    const wsB = stubWs(GLOBAL_SESSION_KEY);
    handleTerminalOpen(wsA);
    handleTerminalOpen(wsB);
    handleTerminalClose(wsA);
    expect(ptyManager.getSession(GLOBAL_SESSION_KEY)).not.toBeNull();
    handleTerminalClose(wsB);
    expect(ptyManager.getSession(GLOBAL_SESSION_KEY)).toBeNull();
  });

  it("per-conv session is unaffected by global refcount and persists across close", () => {
    const C = "real-conv-refcount";
    ptyManager._createSessionForTest(C);
    const ws = stubWs(C);
    handleTerminalOpen(ws);
    handleTerminalClose(ws);
    // Per-conv sessions intentionally outlive WS disconnects so the chat
    // can reopen and see its scrollback.
    expect(ptyManager.getSession(C)).not.toBeNull();
    ptyManager.destroySession(C);
  });
});
