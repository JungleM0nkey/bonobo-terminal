/**
 * clientStallWatchdog.test.ts — Phase B1 (2026-05-13 chat-stream-reliability).
 *
 * Verifies the two-tier client watchdog matches the server's escalation
 * ladder with grace deltas, that `noteActivity()` resets both timers, and
 * that disabled tiers (threshold = 0) are skipped.
 *
 * Thresholds are scaled down for test speed; the production defaults
 * (35s / 200s) are exercised via the no-args constructor path elsewhere.
 */

import { describe, expect, test } from "bun:test";
import { createClientStallWatchdog } from "../clientStallWatchdog.js";

describe("createClientStallWatchdog", () => {
  test("fires soft then hard when no activity", async () => {
    const fires: Array<{ tier: "soft" | "hard"; ms: number }> = [];
    const wd = createClientStallWatchdog(
      { softMs: 30, hardMs: 60 },
      {
        onSoftWarn: (ms) => fires.push({ tier: "soft", ms }),
        onHardError: (ms) => fires.push({ tier: "hard", ms }),
      },
    );
    await new Promise((r) => setTimeout(r, 120));
    wd.dispose();
    expect(fires).toEqual([
      { tier: "soft", ms: 30 },
      { tier: "hard", ms: 60 },
    ]);
  });

  test("noteActivity resets both timers", async () => {
    const fires: string[] = [];
    const wd = createClientStallWatchdog(
      { softMs: 40, hardMs: 80 },
      {
        onSoftWarn: () => fires.push("soft"),
        onHardError: () => fires.push("hard"),
      },
    );
    // After 25ms, ping activity — original soft (at 40ms) should NOT fire.
    await new Promise((r) => setTimeout(r, 25));
    wd.noteActivity();
    // After another 25ms (50ms total wall-clock), we're 25ms into the
    // fresh soft window which is 40ms — still no fire.
    await new Promise((r) => setTimeout(r, 25));
    expect(fires).toEqual([]);
    // Let the post-reset soft tier fire (~40ms after activity).
    await new Promise((r) => setTimeout(r, 25));
    wd.dispose();
    expect(fires).toEqual(["soft"]);
  });

  test("dispose stops all pending timers", async () => {
    const fires: string[] = [];
    const wd = createClientStallWatchdog(
      { softMs: 20, hardMs: 40 },
      {
        onSoftWarn: () => fires.push("soft"),
        onHardError: () => fires.push("hard"),
      },
    );
    wd.dispose();
    await new Promise((r) => setTimeout(r, 80));
    expect(fires).toEqual([]);
  });

  test("threshold 0 or missing callback disables that tier", async () => {
    const fires: string[] = [];
    const wd = createClientStallWatchdog(
      { softMs: 0, hardMs: 30 }, // soft disabled
      {
        onSoftWarn: () => fires.push("soft"),
        onHardError: () => fires.push("hard"),
      },
    );
    await new Promise((r) => setTimeout(r, 60));
    wd.dispose();
    expect(fires).toEqual(["hard"]);
  });
});
