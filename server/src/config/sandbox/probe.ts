/**
 * Capability probes for bwrap + systemd-run. Caches results on the shared
 * `state` singleton. Idempotent — second call is a no-op.
 *
 * Public surface (re-exported from `sandboxPolicy.js` for back-compat):
 *  - probeAll() → ProbeResult
 *  - probeBwrap() (compat wrapper, just the bwrap boolean)
 *  - isSandboxAvailable() (sync getter)
 *  - getProbeState() (snapshot incl. `null` "not yet probed" cases)
 */

import { createLogger } from "../../utils/logger.js";
import { systemReadonlyBinds } from "./bwrapCommon.js";
import { whichSync } from "./interpreters.js";
import { state } from "./state.js";

const log = createLogger("sandbox");

/**
 * Probe whether `systemd-run --user --scope` works on this host.
 * Returns true only when the user manager is reachable AND can create
 * transient scopes — both conditions are required to bypass polkit.
 *
 * Failure modes (all return false, no prompt):
 *   - no XDG_RUNTIME_DIR / DBUS session       → exit 1, "No medium found"
 *   - lingering disabled and no active login  → exit 1
 *   - cgroup delegation off                   → exit non-zero with property error
 */
async function probeSystemdRunUserMode(): Promise<boolean> {
  try {
    const proc = Bun.spawn(
      ["systemd-run", "--user", "--scope", "--quiet", "-p", "MemoryMax=64M", "--", "/usr/bin/true"],
      { stdout: "ignore", stderr: "ignore", stdin: "ignore" },
    );
    return (await proc.exited) === 0;
  } catch {
    return false;
  }
}

/**
 * Probe just the bwrap binary — does NOT touch systemd-run state. Pulled
 * out for clarity; `probeAll` orchestrates both probes.
 */
async function probeBwrapOnly(): Promise<boolean> {
  try {
    // Use /usr/bin/true directly — some distros (e.g. Ubuntu 25.10) ship
    // /usr/bin/true as a symlink to /usr/bin/gnutrue, which can break a
    // /bin/true probe when --symlink + symlink chains interact.
    const probeArgs = ["bwrap", ...systemReadonlyBinds(), "--", "/usr/bin/true"];
    const proc = Bun.spawn(probeArgs, { stdout: "ignore", stderr: "ignore" });
    return (await proc.exited) === 0;
  } catch {
    return false; // expected: bwrap binary missing or namespace denied
  }
}

/**
 * Structured result of a full capability probe. Returned by `probeAll()`.
 * Unlike `getProbeState()` (which exposes `null` for "not yet probed"),
 * every field here is a concrete boolean — the probe has run.
 */
export interface ProbeResult {
  bwrap: boolean;
  systemdRun: boolean;
  systemdRunUserMode: boolean;
}

/**
 * Probe both bwrap and systemd-run capabilities, cache results, and return
 * a structured snapshot. Idempotent — second call returns the cached values.
 */
export async function probeAll(): Promise<ProbeResult> {
  if (state.bwrapProbeResult !== null && state.systemdRunAvailable !== null) {
    return {
      bwrap: state.bwrapProbeResult,
      systemdRun: state.systemdRunAvailable,
      systemdRunUserMode: state.systemdRunUserMode ?? false,
    };
  }

  state.bwrapProbeResult = await probeBwrapOnly();
  state.systemdRunAvailable = whichSync("systemd-run") !== null;
  state.systemdRunUserMode = state.systemdRunAvailable
    ? await probeSystemdRunUserMode()
    : false;

  if (!state.bwrapProbeResult) {
    log.warn(
      "bubblewrap probe failed — run_code tool disabled. " +
      "Check kernel.unprivileged_userns_clone=1 or container security policy.",
    );
  } else {
    const mode = !state.systemdRunAvailable
      ? "no"
      : state.systemdRunUserMode
        ? "user"
        : "skipped (no user manager — cgroup limits disabled)";
    log.info(`Sandbox available (bwrap OK, systemd-run: ${mode})`);
  }

  return {
    bwrap: state.bwrapProbeResult,
    systemdRun: state.systemdRunAvailable,
    systemdRunUserMode: state.systemdRunUserMode,
  };
}

/**
 * Compat wrapper for the previous public `probeBwrap()` surface — callers
 * in `services/sandbox/probe.ts` and `runAsUserSandboxed.live.ts` are
 * unchanged.
 */
export async function probeBwrap(): Promise<boolean> {
  return (await probeAll()).bwrap;
}

/** Synchronous check after probe has run. */
export function isSandboxAvailable(): boolean {
  return state.bwrapProbeResult === true;
}

/**
 * Snapshot of the cached probe state. Callers needing to gate on probe
 * availability without reading module-level globals use this accessor.
 * Values are `null` before `probeAll()` has been awaited.
 */
export interface ProbeState {
  bwrap: boolean | null;
  systemdRun: boolean | null;
  systemdRunUserMode: boolean | null;
}

export function getProbeState(): ProbeState {
  return {
    bwrap: state.bwrapProbeResult,
    systemdRun: state.systemdRunAvailable,
    systemdRunUserMode: state.systemdRunUserMode,
  };
}
