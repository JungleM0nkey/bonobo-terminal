import { describe, it, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { applySchema } from "../../../services/diagnostics/store.js";
import { readConfig, writeConfig, readTuning } from "../../../services/diagnostics/config.js";

function fresh(): Database {
  const db = new Database(":memory:");
  applySchema(db);
  return db;
}

describe("config", () => {
  it("readConfig returns spec defaults", () => {
    const c = readConfig(fresh());
    expect(c.diagnosticsLevel).toBe("info");
    expect(c.retentionDays).toBe(7);
    expect(c.retentionMaxRows).toBe(100000);
    expect(c.otlpExporterEnabled).toBe(false);
    expect(c.otlpExporterUrl).toBeNull();
  });

  it("writeConfig persists changes", () => {
    const db = fresh();
    writeConfig(db, { diagnosticsLevel: "errors", retentionDays: 30 });
    const c = readConfig(db);
    expect(c.diagnosticsLevel).toBe("errors");
    expect(c.retentionDays).toBe(30);
  });

  it("readTuning honors env overrides", () => {
    const t = readTuning({
      BONOBO_DIAG_RING_SIZE: "500",
      BONOBO_DIAG_DEDUP_MS: "2000",
      BONOBO_DIAG_RATE_LIMIT: "100,300",
    });
    expect(t.ringCapacity).toBe(500);
    expect(t.dedupMs).toBe(2000);
    expect(t.rateLimit).toEqual({ ratePerSec: 100, burst: 300 });
  });

  it("readTuning uses spec defaults when env is absent", () => {
    const t = readTuning({});
    expect(t.ringCapacity).toBe(1000);
    expect(t.dedupMs).toBe(1000);
    expect(t.fingerprintFlushMs).toBe(30000);
    expect(t.statsWindow).toBe(100);
    expect(t.rateLimit).toEqual({ ratePerSec: 50, burst: 200 });
    expect(t.queueMax).toBe(5000);
    expect(t.sweepBatch).toBe(1000);
    expect(t.sweepMs).toBe(300000);
  });
});
