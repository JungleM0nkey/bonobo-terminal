// ---------------------------------------------------------------------------
// In-flight presets-fetch dedup. AppLayout fires `loadPresets()` on every
// `presetChangedSeq` bump (and React StrictMode double-invokes effects in
// dev); without dedup the boot path can issue ~9 concurrent identical
// requests. Module-scoped so it survives store recreations and stays out of
// reactive state.
// ---------------------------------------------------------------------------

let inflight: Promise<void> | null = null;

export function dedupPresetsLoad(fn: () => Promise<void>): Promise<void> {
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      await fn();
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}
