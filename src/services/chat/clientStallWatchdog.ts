/**
 * clientStallWatchdog.ts
 *
 * Frontend mirror of the server-side three-tier watchdog (Phase B of the
 * 2026-05-13 chat-stream-reliability roadmap). Detects transport-level
 * silence (no SSE events at all) and escalates through two tiers before
 * the hard error cap.
 *
 * Grace deltas keep the SERVER authoritative:
 *   - softMs default 35s   (5s after the server's 30s soft warn)
 *   - hardMs default 200s  (20s after the server's 180s abort)
 *
 * On every chunk the reader receives, call `noteActivity()` — this resets
 * both timers. Server-emitted `thinking` / `stream_warning` events count
 * as activity because they arrive over the same SSE channel.
 *
 * Extracted out of `sseReader.ts` for the same reason as the server's
 * stallWatchdog: keeps the helper testable in isolation from the parent
 * module's other concerns.
 */

export interface ClientStallTiers {
  /** Soft warn threshold in ms (default 35_000). 0 disables the tier. */
  softMs?: number;
  /** Hard error threshold in ms (default 200_000). 0 disables the tier. */
  hardMs?: number;
}

export interface ClientStallCallbacks {
  /** Called once when the soft tier fires (default 35s of silence). */
  onSoftWarn?: (silentMs: number) => void;
  /** Called once when the hard tier fires (default 200s of silence). The
   *  parent reader is expected to surface this as an error and close the
   *  stream. */
  onHardError?: (silentMs: number) => void;
}

export interface ClientStallWatchdog {
  /** Reset both timers — call from the read loop on every chunk. */
  noteActivity: () => void;
  /** Cancel both timers permanently — call in a `finally` when the read
   *  loop exits. */
  dispose: () => void;
}

const DEFAULT_SOFT_MS = 35_000;
const DEFAULT_HARD_MS = 200_000;

export function createClientStallWatchdog(
  tiers: ClientStallTiers = {},
  callbacks: ClientStallCallbacks = {},
): ClientStallWatchdog {
  const softMs = tiers.softMs ?? DEFAULT_SOFT_MS;
  const hardMs = tiers.hardMs ?? DEFAULT_HARD_MS;
  let softTimer: ReturnType<typeof setTimeout> | undefined;
  let hardTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  const arm = (): void => {
    if (disposed) return;
    if (softMs > 0 && callbacks.onSoftWarn) {
      softTimer = setTimeout(() => {
        try { callbacks.onSoftWarn?.(softMs); } catch { /* ignore */ }
      }, softMs);
    }
    if (hardMs > 0 && callbacks.onHardError) {
      hardTimer = setTimeout(() => {
        try { callbacks.onHardError?.(hardMs); } catch { /* ignore */ }
      }, hardMs);
    }
  };

  const clear = (): void => {
    if (softTimer != null) { clearTimeout(softTimer); softTimer = undefined; }
    if (hardTimer != null) { clearTimeout(hardTimer); hardTimer = undefined; }
  };

  arm();

  return {
    noteActivity: () => {
      if (disposed) return;
      clear();
      arm();
    },
    dispose: () => {
      disposed = true;
      clear();
    },
  };
}
