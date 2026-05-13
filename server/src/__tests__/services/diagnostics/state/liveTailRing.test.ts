import { describe, it, expect } from "bun:test";
import { createLiveTailRing } from "../../../../services/diagnostics/state/liveTailRing.js";
import type { DiagnosticEvent } from "../../../../types/diagnostics.js";

function mkEvent(id: string): DiagnosticEvent {
  return {
    id, ts: 0, kind: "app.startup", level: "info",
    source: "backend", attrs: {}, schemaVersion: 1,
  };
}

describe("liveTailRing", () => {
  it("backfills inserted events in order", () => {
    const ring = createLiveTailRing(3);
    ring.push(mkEvent("a"));
    ring.push(mkEvent("b"));
    expect(ring.backfill().map((e) => e.id)).toEqual(["a", "b"]);
  });

  it("evicts oldest when capacity is exceeded", () => {
    const ring = createLiveTailRing(2);
    ring.push(mkEvent("a"));
    ring.push(mkEvent("b"));
    ring.push(mkEvent("c"));
    expect(ring.backfill().map((e) => e.id)).toEqual(["b", "c"]);
  });

  it("upsert replaces an in-place row by id (dedup updates)", () => {
    const ring = createLiveTailRing(3);
    ring.push(mkEvent("a"));
    ring.push(mkEvent("b"));
    const replacement = { ...mkEvent("a"), ts: 100 };
    ring.upsert(replacement);
    const got = ring.backfill();
    expect(got).toHaveLength(2);
    const a = got.find((e) => e.id === "a");
    expect(a?.ts).toBe(100);
  });
});
