/**
 * stalledRoundLog.test.ts — Phase E2 (2026-05-13 chat-stream-reliability
 * roadmap). Verifies the dedicated NDJSON log path picks up rounds that
 * stalled or hit the watchdog tiers, with a bounded gapsMs array.
 *
 * The store is constructed with explicit file paths so the tests stay
 * self-contained — no reliance on the production logs directory.
 */

import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStalledRoundLogger } from "../../../../services/chat/diagnostics/stalledRoundLog.js";
import type { RoundTelemetry } from "../../../../services/telemetryCollector.js";

let tmpDir: string;
let logPath: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "bonobo-stalled-"));
  logPath = join(tmpDir, "stalled-rounds.ndjson");
});

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

function makeRound(overrides: Partial<RoundTelemetry> = {}): RoundTelemetry {
  return {
    roundNumber: 3,
    startMs: 1000,
    durationMs: 194_000,
    ttftMs: 1416,
    promptTokens: 0,
    completionTokens: 0,
    toolCallsMade: [],
    finishReason: "stalled",
    lastChunkMs: 2416,
    streamByteCount: 47,
    sseEventCount: 1,
    stallWarnCount: 2,
    firstStallTier: "soft",
    gapsMs: [193_250, 0],
    ...overrides,
  };
}

describe("createStalledRoundLogger", () => {
  test("records a stalled round as a single NDJSON line", () => {
    const logger = createStalledRoundLogger({ filePath: logPath, maxBytes: 1_000_000 });
    logger.record(
      makeRound(),
      {
        convId: "4255db79",
        requestId: "85dc542f",
        presetId: "deepinfra-glm-5.1",
        remote: true,
        ts: "2026-05-13T20:31:09.953Z",
      },
    );

    const raw = readFileSync(logPath, "utf-8");
    const lines = raw.trim().split("\n");
    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0]);
    expect(entry.convId).toBe("4255db79");
    expect(entry.roundNumber).toBe(3);
    expect(entry.finishReason).toBe("stalled");
    expect(entry.streamByteCount).toBe(47);
    expect(entry.gapsMs).toEqual([193_250, 0]);
    expect(entry.firstStallTier).toBe("soft");
    expect(entry.stallWarnCount).toBe(2);
    expect(entry.presetId).toBe("deepinfra-glm-5.1");
    expect(entry.ts).toBe("2026-05-13T20:31:09.953Z");
  });

  test("appends multiple records without overwriting", () => {
    const logger = createStalledRoundLogger({ filePath: logPath, maxBytes: 1_000_000 });
    logger.record(makeRound({ roundNumber: 1 }), { convId: "c1", requestId: "r1", presetId: "p", remote: true });
    logger.record(makeRound({ roundNumber: 2 }), { convId: "c1", requestId: "r1", presetId: "p", remote: true });

    const lines = readFileSync(logPath, "utf-8").trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]).roundNumber).toBe(1);
    expect(JSON.parse(lines[1]).roundNumber).toBe(2);
  });

  test("rotates the file when size exceeds maxBytes (rename to .1, fresh file)", () => {
    // Pre-fill the log past the size cap
    writeFileSync(logPath, "x".repeat(150));
    const logger = createStalledRoundLogger({ filePath: logPath, maxBytes: 100 });
    logger.record(makeRound(), { convId: "c", requestId: "r", presetId: "p", remote: true });

    // Rotated file exists with the original content
    const rotated = readFileSync(`${logPath}.1`, "utf-8");
    expect(rotated.length).toBe(150);

    // New file contains exactly the one new record
    const fresh = readFileSync(logPath, "utf-8").trim().split("\n");
    expect(fresh).toHaveLength(1);
    expect(JSON.parse(fresh[0]).roundNumber).toBe(3);
  });

  test("creates the directory lazily on first record", () => {
    const nested = join(tmpDir, "nested", "deep", "stalled.ndjson");
    const logger = createStalledRoundLogger({ filePath: nested, maxBytes: 1_000_000 });
    logger.record(makeRound(), { convId: "c", requestId: "r", presetId: "p", remote: true });
    expect(statSync(nested).isFile()).toBe(true);
  });
});
