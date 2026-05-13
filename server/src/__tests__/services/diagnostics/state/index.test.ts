import { describe, it, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { applySchema } from "../../../../services/diagnostics/store.js";
import { createDiagnosticsState } from "../../../../services/diagnostics/state/index.js";

describe("state/index", () => {
  it("exposes all state modules via factory", () => {
    const db = new Database(":memory:");
    applySchema(db);
    const state = createDiagnosticsState({
      db,
      ringCapacity: 10,
      dedupMs: 1000,
      fingerprintFlushMs: 30000,
      statsWindow: 100,
      rateLimit: { ratePerSec: 50, burst: 200 },
    });

    expect(state.liveTailRing).toBeDefined();
    expect(state.dedupWindow).toBeDefined();
    expect(state.fingerprintIndex).toBeDefined();
    expect(state.inFlightRegistry).toBeDefined();
    expect(state.toolStatsWindow).toBeDefined();
    expect(state.rateLimiter).toBeDefined();

    state.shutdown();
  });
});
