/**
 * Telemetry collector unit tests.
 *
 * The collector is a module-level singleton, so each test clears all
 * conversations via `clearAllTelemetry()` to isolate state.
 *
 * Covers Phase H3 (`recordFinishRate`, `snapshotAllRequests`) and the F1+F2
 * follow-ups (LRU eviction on the outer Map, `clearAllTelemetry`).
 */
import { describe, it, expect, beforeEach } from "bun:test";
import {
  startRequest,
  recordFinishRate,
  snapshotAllRequests,
  clearAllTelemetry,
  clearTelemetry,
  getTelemetry,
  getMaxConversationsTracked,
} from "../../services/telemetryCollector.js";

function seedInit() {
  return {
    presetId: "p",
    presetLabel: "L",
    remote: false,
    nativeToolCalling: false,
    modelId: "m",
    systemPromptLength: 0,
    cliToolContextLength: 0,
    toolsSelected: [],
    toolTriggersFired: [],
    patternsInjected: [],
    mcpToolsCount: 0,
    discoverableCount: 0,
    toolCap: 16,
  };
}

describe("telemetryCollector", () => {
  beforeEach(() => {
    clearAllTelemetry();
  });

  describe("recordFinishRate", () => {
    it("writes all four rollup fields onto the existing request", () => {
      const req = startRequest("c1", seedInit());
      recordFinishRate(req, {
        roundsUsed: 7,
        maxRoundsHit: true,
        synthesisProducedContent: false,
        scaffoldHeuristic: true,
      });
      expect(req.roundsUsed).toBe(7);
      expect(req.maxRoundsHit).toBe(true);
      expect(req.synthesisProducedContent).toBe(false);
      expect(req.scaffoldHeuristic).toBe(true);
    });

    it("is idempotent — re-invocation overwrites prior values", () => {
      const req = startRequest("c1", seedInit());
      recordFinishRate(req, {
        roundsUsed: 3,
        maxRoundsHit: false,
        synthesisProducedContent: true,
        scaffoldHeuristic: false,
      });
      recordFinishRate(req, {
        roundsUsed: 16,
        maxRoundsHit: true,
        synthesisProducedContent: false,
        scaffoldHeuristic: true,
      });
      expect(req.roundsUsed).toBe(16);
      expect(req.maxRoundsHit).toBe(true);
      expect(req.synthesisProducedContent).toBe(false);
      expect(req.scaffoldHeuristic).toBe(true);
    });
  });

  describe("ring buffer (per-conversation)", () => {
    it("evicts the oldest entry on the 11th request to the same conv", () => {
      const ids: string[] = [];
      for (let i = 0; i < 11; i++) {
        const r = startRequest("conv-A", seedInit());
        ids.push(r.requestId);
      }
      const ring = getTelemetry("conv-A");
      expect(ring.length).toBe(10);
      // The first request should be gone; the rest preserved in order.
      expect(ring.map((r) => r.requestId)).toEqual(ids.slice(1));
    });
  });

  describe("snapshotAllRequests", () => {
    it("returns shallow-copied entries — mutating the result leaves source untouched", () => {
      const req = startRequest("c1", seedInit());
      recordFinishRate(req, {
        roundsUsed: 4,
        maxRoundsHit: false,
        synthesisProducedContent: true,
        scaffoldHeuristic: false,
      });

      const snap = snapshotAllRequests();
      // Mutate the snapshot
      snap[0].roundsUsed = 9999;
      snap[0].requestId = "tampered";

      // Source ring should be untouched
      const stillThere = getTelemetry("c1")[0];
      expect(stillThere.roundsUsed).toBe(4);
      expect(stillThere.requestId).toBe(req.requestId);
    });

    it("sorts oldest → newest across conversations", async () => {
      const a = startRequest("c1", seedInit());
      // small wait so timestamps differ (Date.now() granularity is ms)
      await new Promise((r) => setTimeout(r, 2));
      const b = startRequest("c2", seedInit());
      await new Promise((r) => setTimeout(r, 2));
      const c = startRequest("c1", seedInit());

      const snap = snapshotAllRequests();
      expect(snap.length).toBe(3);
      expect(snap[0].requestId).toBe(a.requestId);
      expect(snap[1].requestId).toBe(b.requestId);
      expect(snap[2].requestId).toBe(c.requestId);
    });
  });

  describe("clearAllTelemetry (F2)", () => {
    it("drops every conversation and reports the count", () => {
      startRequest("c1", seedInit());
      startRequest("c2", seedInit());
      startRequest("c3", seedInit());
      expect(snapshotAllRequests().length).toBe(3);

      const { clearedConversations } = clearAllTelemetry();
      expect(clearedConversations).toBe(3);
      expect(snapshotAllRequests().length).toBe(0);
    });

    it("returns 0 when the store is already empty", () => {
      const { clearedConversations } = clearAllTelemetry();
      expect(clearedConversations).toBe(0);
    });
  });

  describe("outer-Map LRU (F1)", () => {
    it("evicts the oldest conversation when the cap is exceeded", () => {
      const cap = getMaxConversationsTracked();
      // Seed exactly `cap` conversations
      for (let i = 0; i < cap; i++) {
        startRequest(`conv-${i}`, seedInit());
      }
      // All present
      expect(getTelemetry("conv-0").length).toBe(1);
      expect(snapshotAllRequests().length).toBe(cap);

      // One more — conv-0 should be evicted
      startRequest("conv-overflow", seedInit());
      expect(getTelemetry("conv-0").length).toBe(0);
      expect(getTelemetry("conv-overflow").length).toBe(1);
      expect(snapshotAllRequests().length).toBe(cap);
    });

    it("bumps recency on access — a re-used conv survives later evictions", () => {
      const cap = getMaxConversationsTracked();
      // Seed `cap` conversations
      for (let i = 0; i < cap; i++) {
        startRequest(`conv-${i}`, seedInit());
      }
      // Touch conv-0 again to bump it to the tail
      startRequest("conv-0", seedInit());
      // The new oldest is conv-1, not conv-0
      expect(getTelemetry("conv-1").length).toBe(1);

      // Overflow by one — conv-1 (the new oldest) should be evicted, not conv-0
      startRequest("conv-new", seedInit());
      expect(getTelemetry("conv-1").length).toBe(0);
      expect(getTelemetry("conv-0").length).toBe(2); // ring kept its two entries
    });
  });

  describe("clearTelemetry (per-conv)", () => {
    it("removes just one conversation's ring", () => {
      startRequest("a", seedInit());
      startRequest("b", seedInit());
      clearTelemetry("a");
      expect(getTelemetry("a").length).toBe(0);
      expect(getTelemetry("b").length).toBe(1);
    });
  });
});
