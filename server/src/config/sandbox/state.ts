/**
 * Module-level cached state for the sandbox policy modules.
 *
 * All cached singletons collected on one struct so callers can never read
 * a half-set state and so `_resetForTest()` can reset them atomically.
 *
 * `null` means "not yet probed/resolved"; once set, the value persists for
 * the life of the process (except via `_resetForTest`).
 */

import type { Language } from "./types.js";

export interface SandboxState {
  resolvedInterpreters: Record<Language, string | null> | null;
  bwrapProbeResult: boolean | null;
  systemdRunAvailable: boolean | null;
  // `--user` requires a working user manager (XDG_RUNTIME_DIR + DBUS session,
  // typically lingering enabled). When true, the system-bus polkit gate is
  // bypassed and no auth prompt is triggered.
  systemdRunUserMode: boolean | null;
}

export const state: SandboxState = {
  resolvedInterpreters: null,
  bwrapProbeResult: null,
  systemdRunAvailable: null,
  systemdRunUserMode: null,
};

/**
 * @internal Test-only. Resets all cached probe + interpreter state so a
 * suite can stub `whichSync` / `Bun.spawn` and exercise the boot path
 * deterministically. NOT part of the public API.
 */
export function _resetForTest(): void {
  state.resolvedInterpreters = null;
  state.bwrapProbeResult = null;
  state.systemdRunAvailable = null;
  state.systemdRunUserMode = null;
}
