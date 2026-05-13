/**
 * stallWatchdog.ts
 *
 * Per-chunk stall watchdog used by `readLLMStream`. Schedules up to three
 * concurrent timers each iteration of the SSE read loop:
 *
 *   1. softTimer  (warnTiers.softMs)  — fires `onIdleTier("soft", silentMs)`
 *      as a side-effect; the stream survives.
 *   2. hardTimer  (warnTiers.hardMs)  — fires `onIdleTier("hard", silentMs)`
 *      as a side-effect; the stream survives.
 *   3. stallTimer (stallTimeoutMs)    — *rejects* the returned promise with
 *      `LLM stream stalled -- no data received for Ns`. The reader bubbles
 *      this out and lets `streamErrorClassifier` translate it into a chat
 *      SSE error.
 *
 * Each invocation produces a fresh promise + a `clear()` cleanup that the
 * caller MUST invoke (typically in a `finally`). Reused across loop
 * iterations: every call effectively "resets" the silence clock because the
 * caller arms a new watchdog after every chunk it reads.
 *
 * Extracted from `streamReader.ts` so the watchdog logic can be tested in
 * isolation. Co-locating the watchdog in `streamReader.ts` would cause Bun's
 * process-global `mock.module()` registry (see roundExecutor.test.ts) to
 * shadow the implementation when both files run in the same `bun test`
 * invocation.
 */

export interface StallWatchdogTiers {
  /** Soft idle threshold in ms. Fires `onIdleTier("soft", softMs)`. */
  softMs: number;
  /** Hard idle threshold in ms. Fires `onIdleTier("hard", hardMs)`. */
  hardMs: number;
  /** Side-effect callback for soft + hard tiers. Errors are caught and
   *  logged by the caller via `onWarnError`. */
  onIdleTier: (tier: "soft" | "hard", silentMs: number) => Promise<void> | void;
}

export interface StallWatchdog {
  /** A promise that NEVER resolves and rejects only at `stallTimeoutMs`.
   *  Race this against the upstream `reader.read()` call. */
  rejection: Promise<never>;
  /** Cancels all three timers. MUST be called in the read loop's `finally`
   *  to avoid lingering setTimeout handles. */
  clear: () => void;
}

/**
 * Arm the three-tier watchdog for one iteration of the SSE read loop.
 *
 * `warnTiers` thresholds below 1 are ignored; thresholds at or above
 * `stallTimeoutMs` are also ignored (they would race the hard cap with
 * no useful signal).
 */
export function armStallWatchdog(
  stallTimeoutMs: number,
  warnTiers?: StallWatchdogTiers,
  onWarnError?: (tier: "soft" | "hard", err: Error) => void,
): StallWatchdog {
  let stallTimer: ReturnType<typeof setTimeout> | undefined;
  let softTimer: ReturnType<typeof setTimeout> | undefined;
  let hardTimer: ReturnType<typeof setTimeout> | undefined;

  const rejection = new Promise<never>((_, reject) => {
    stallTimer = setTimeout(
      () =>
        reject(
          new Error(
            `LLM stream stalled -- no data received for ${stallTimeoutMs / 1000}s`,
          ),
        ),
      stallTimeoutMs,
    );
  });

  const fireTier = (tier: "soft" | "hard", silentMs: number): void => {
    if (!warnTiers) return;
    try {
      const ret = warnTiers.onIdleTier(tier, silentMs);
      // Async errors from a returned promise are routed too.
      if (ret && typeof (ret as Promise<unknown>).catch === "function") {
        (ret as Promise<unknown>).catch((err: unknown) =>
          onWarnError?.(tier, err as Error),
        );
      }
    } catch (err) {
      onWarnError?.(tier, err as Error);
    }
  };

  if (warnTiers && warnTiers.softMs > 0 && warnTiers.softMs < stallTimeoutMs) {
    softTimer = setTimeout(() => fireTier("soft", warnTiers.softMs), warnTiers.softMs);
  }
  if (warnTiers && warnTiers.hardMs > 0 && warnTiers.hardMs < stallTimeoutMs) {
    hardTimer = setTimeout(() => fireTier("hard", warnTiers.hardMs), warnTiers.hardMs);
  }

  return {
    rejection,
    clear: () => {
      clearTimeout(stallTimer);
      clearTimeout(softTimer);
      clearTimeout(hardTimer);
    },
  };
}
