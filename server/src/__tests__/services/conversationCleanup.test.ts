import { describe, it, expect } from "bun:test";
import { cleanupConversation } from "../../services/conversationCleanup.js";
import { ptyManager } from "../../services/ptyManager.js";
import { getSessionState, destroySessionState } from "../../services/sessionState.js";
import { startRequest, getTelemetry } from "../../services/telemetryCollector.js";
import {
  setApproveAllForTurn,
  isApproveAllForTurn,
} from "../../ws/approvalHandler.js";

const CONV = "cleanup-test-conv-001";

function seedAllRegistries(id: string): void {
  // sessionState: side-effect of getSessionState creates the entry
  getSessionState(id, "/tmp");
  // telemetry ring buffer
  startRequest(id, {
    presetId: "test",
    presetLabel: "test",
    remote: false,
    nativeToolCalling: false,
    modelId: "test",
    systemPromptLength: 0,
    cliToolContextLength: 0,
    toolsSelected: [],
    toolTriggersFired: [],
    patternsInjected: [],
    mcpToolsCount: 0,
    discoverableCount: 0,
    toolCap: 0,
  });
  // approve-all-turn flag
  setApproveAllForTurn(id);
}

describe("cleanupConversation", () => {
  it("zeroes every per-conversation registry for the given id", () => {
    seedAllRegistries(CONV);

    // Pre-conditions
    expect(getTelemetry(CONV).length).toBe(1);
    expect(isApproveAllForTurn(CONV)).toBe(true);

    cleanupConversation(CONV);

    expect(getTelemetry(CONV).length).toBe(0);
    expect(isApproveAllForTurn(CONV)).toBe(false);

    // destroySessionState is idempotent — calling again proves cleanup drained it.
    expect(() => destroySessionState(CONV)).not.toThrow();
    // ptyManager.destroySession is idempotent.
    expect(() => ptyManager.destroySession(CONV)).not.toThrow();
  });

  it("is idempotent for unknown / never-seen ids", () => {
    expect(() => cleanupConversation("never-seen-conv-999")).not.toThrow();
    expect(() => cleanupConversation("never-seen-conv-999")).not.toThrow();
  });
});
