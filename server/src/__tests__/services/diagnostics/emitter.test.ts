import { describe, it, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { applySchema } from "../../../services/diagnostics/store.js";
import { createEmitter } from "../../../services/diagnostics/emitter.js";
import { createDiagnosticsState } from "../../../services/diagnostics/state/index.js";
import { createRedactor } from "../../../services/diagnostics/redactor.js";

const REDACT = createRedactor({
  stripKeys: ["apikey"],
  stripPatterns: [],
  stripPathFragments: [],
  truncate: { stringMax: 2000, stackFramesMax: 50 },
});

function setup() {
  const db = new Database(":memory:");
  applySchema(db);
  const state = createDiagnosticsState({
    db, ringCapacity: 100, dedupMs: 1000, fingerprintFlushMs: 30000,
    statsWindow: 100, rateLimit: { ratePerSec: 1000, burst: 1000 },
  });
  return { db, state };
}

describe("emitter", () => {
  it("writes redacted attrs to SQLite", () => {
    const { db, state } = setup();
    const emit = createEmitter({ db, state, redact: REDACT, level: "info", queueMax: 1000, sourceDefault: "backend" });
    emit({ kind: "tool.call", level: "info", attrs: { name: "x", apiKey: "leak" } });
    const row = db.query("SELECT attrs_json FROM events LIMIT 1").get() as { attrs_json: string };
    expect(JSON.parse(row.attrs_json).apiKey).toBe("[REDACTED]");
    state.shutdown();
  });

  it("skips events below the configured level floor", () => {
    const { db, state } = setup();
    const emit = createEmitter({ db, state, redact: REDACT, level: "errors", queueMax: 1000, sourceDefault: "backend" });
    emit({ kind: "tool.call", level: "info", attrs: {} });
    expect((db.query("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n).toBe(0);
    state.shutdown();
  });

  it("captures errors thrown by the redactor and increments dropped", () => {
    const { db, state } = setup();
    const poisoned = (() => { throw new Error("boom"); }) as unknown as ReturnType<typeof createRedactor>;
    const emit = createEmitter({ db, state, redact: poisoned, level: "info", queueMax: 1000, sourceDefault: "backend" });
    expect(() => emit({ kind: "tool.call", level: "info", attrs: {} })).not.toThrow();
    expect(emit.dropped()).toBe(1);
    state.shutdown();
  });

  it("coalesces repeated events via dedupWindow", () => {
    const { db, state } = setup();
    const emit = createEmitter({ db, state, redact: REDACT, level: "info", queueMax: 1000, sourceDefault: "backend", now: () => 1000 });
    emit({ kind: "llama.crash", level: "error", attrs: { exitCode: 134, stack: "Error\n  at foo:1:1" } });
    emit({ kind: "llama.crash", level: "error", attrs: { exitCode: 134, stack: "Error\n  at foo:1:1" } });
    const rows = db.query("SELECT repeat_count FROM events").all() as Array<{ repeat_count: number }>;
    expect(rows).toHaveLength(1);
    expect(rows[0].repeat_count).toBe(2);
    state.shutdown();
  });

  it("rate-limit drops increment droppedBackpressure", () => {
    const { db } = setup();
    const state = createDiagnosticsState({
      db, ringCapacity: 100, dedupMs: 1000, fingerprintFlushMs: 30000,
      statsWindow: 100, rateLimit: { ratePerSec: 1, burst: 1 },
    });
    const emit = createEmitter({ db, state, redact: REDACT, level: "info", queueMax: 1000, sourceDefault: "backend", now: () => 1000 });
    emit({ kind: "tool.call", level: "info", attrs: {} });
    emit({ kind: "tool.call", level: "info", attrs: {} });
    expect(emit.droppedBackpressure()).toBe(1);
    state.shutdown();
  });
});
