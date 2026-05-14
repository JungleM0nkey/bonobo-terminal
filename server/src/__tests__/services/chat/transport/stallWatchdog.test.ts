/**
 * stallWatchdog.test.ts
 *
 * Covers the three-tier stall watchdog (Phase A1 of the 2026-05-13
 * chat-stream-reliability roadmap) at the helper boundary so the tests
 * dodge Bun's process-global `mock.module()` registry — `roundExecutor.test.ts`
 * stubs the parent `streamReader.js` module out, which would otherwise
 * shadow this file's implementation. Testing the helper directly keeps
 * us on a path no other test has mocked.
 *
 * Acceptance criteria (Phase A1, roadmap §A1):
 *   - soft tier fires at ~softMs of silence (callback only, watchdog
 *     promise stays pending)
 *   - hard tier fires at ~hardMs of silence (callback only)
 *   - the watchdog `rejection` promise rejects at `stallTimeoutMs` with
 *     a "stream stalled" message
 *   - warn-tier callbacks receive (tier, silentMs) — silentMs matches
 *     the configured threshold (synthetic; real silence has jitter)
 *
 * Timing uses scaled-down thresholds (soft=80ms / hard=160ms / abort=300ms)
 * so the whole suite stays well under the 1s per-file budget enforced by
 * the `*.test.ts` convention in CLAUDE.md.
 */

import { describe, expect, test } from "bun:test";
import { armStallWatchdog } from "../../../../services/chat/transport/stallWatchdog.js";

interface TierFire {
  tier: "soft" | "hard";
  silentMs: number;
  firedAt: number;
}

describe("armStallWatchdog", () => {
  test("fires soft then hard then rejects at the hard cap", async () => {
    const tiers: TierFire[] = [];
    const start = Date.now();
    const wd = armStallWatchdog(
      /* stallTimeoutMs */ 300,
      {
        softMs: 80,
        hardMs: 160,
        onIdleTier: (tier, silentMs) => {
          tiers.push({ tier, silentMs, firedAt: Date.now() - start });
        },
      },
    );

    await expect(wd.rejection).rejects.toThrow(/stalled/);
    wd.clear();

    expect(tiers).toHaveLength(2);
    expect(tiers[0].tier).toBe("soft");
    expect(tiers[1].tier).toBe("hard");

    // Tiers fired at roughly their thresholds (generous CI slack)
    expect(tiers[0].firedAt).toBeGreaterThanOrEqual(70);
    expect(tiers[0].firedAt).toBeLessThan(160);
    expect(tiers[1].firedAt).toBeGreaterThanOrEqual(150);
    expect(tiers[1].firedAt).toBeLessThan(300);

    // silentMs reported matches the configured threshold
    expect(tiers[0].silentMs).toBe(80);
    expect(tiers[1].silentMs).toBe(160);
  });

  test("clear() prevents both warn tiers from firing", async () => {
    const tiers: TierFire[] = [];
    const wd = armStallWatchdog(
      /* stallTimeoutMs */ 200,
      {
        softMs: 30,
        hardMs: 60,
        onIdleTier: (tier, silentMs) => {
          tiers.push({ tier, silentMs, firedAt: 0 });
        },
      },
    );
    // Cancel before either timer fires
    wd.clear();
    await new Promise((r) => setTimeout(r, 120));
    expect(tiers).toHaveLength(0);
  });

  test("ignores warn tiers when softMs or hardMs >= stallTimeoutMs", async () => {
    const tiers: TierFire[] = [];
    const wd = armStallWatchdog(
      /* stallTimeoutMs */ 50,
      {
        softMs: 60,   // above hard cap → must be skipped
        hardMs: 50,   // equal to hard cap → must be skipped
        onIdleTier: (tier, silentMs) => {
          tiers.push({ tier, silentMs, firedAt: 0 });
        },
      },
    );
    await expect(wd.rejection).rejects.toThrow(/stalled/);
    wd.clear();
    expect(tiers).toHaveLength(0);
  });

  test("absent warnTiers leaves only the hard cap active", async () => {
    const wd = armStallWatchdog(/* stallTimeoutMs */ 50);
    await expect(wd.rejection).rejects.toThrow(/stalled/);
    wd.clear();
  });

  test("a throwing onIdleTier callback routes through onWarnError", async () => {
    const seen: Array<{ tier: "soft" | "hard"; msg: string }> = [];
    const wd = armStallWatchdog(
      /* stallTimeoutMs */ 200,
      {
        softMs: 40,
        hardMs: 80,
        onIdleTier: () => {
          throw new Error("callback boom");
        },
      },
      (tier, err) => { seen.push({ tier, msg: err.message }); },
    );
    await expect(wd.rejection).rejects.toThrow(/stalled/);
    wd.clear();
    // Both tiers reported the error via the routed channel
    expect(seen).toEqual([
      { tier: "soft", msg: "callback boom" },
      { tier: "hard", msg: "callback boom" },
    ]);
  });
});
