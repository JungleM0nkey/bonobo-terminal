import { describe, it, expect } from "bun:test";
import { createInFlightRegistry } from "../../../../services/diagnostics/state/inFlightRegistry.js";

describe("inFlightRegistry", () => {
  it("tracks start and end of a call", () => {
    const reg = createInFlightRegistry();
    reg.start("c1", { tool: "exec_command", startedAt: 1000, convId: "conv-a" });
    expect(reg.list()).toHaveLength(1);
    expect(reg.list()[0].tool).toBe("exec_command");
    reg.end("c1");
    expect(reg.list()).toHaveLength(0);
  });

  it("computes elapsed against now()", () => {
    const reg = createInFlightRegistry();
    reg.start("c1", { tool: "exec_command", startedAt: 1000, convId: "conv-a" });
    const snap = reg.snapshot(13500);
    expect(snap[0].elapsedMs).toBe(12500);
  });

  it("ignores end() for unknown callId", () => {
    const reg = createInFlightRegistry();
    expect(() => reg.end("nope")).not.toThrow();
  });
});
