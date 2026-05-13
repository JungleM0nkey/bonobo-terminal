/**
 * systemd-run scope prefix builders. Best-effort: returns [] when the
 * user manager is unreachable (which means the bwrap sandbox still applies,
 * just without cgroup limits).
 *
 * `--user --scope` exclusively — on user-lingered sessions this talks to
 * the user manager and bypasses the system-bus polkit gate. Without a
 * usable user manager we return [] (skip cgroup limits, best-effort) rather
 * than fall back to system-mode `--scope`, which would polkit-prompt the
 * operator for every transient scope.
 */

import { state } from "./state.js";
import { EXEC_PROFILE_DEFAULTS, type ExecProfileLimits } from "./types.js";

/**
 * Returns [] when systemd-run isn't installed OR when --user mode probe
 * failed — both cases collapse to "no cgroup limits" (best-effort).
 */
function systemdRunHeader(): string[] {
  if (!state.systemdRunAvailable || !state.systemdRunUserMode) return [];
  return ["systemd-run", "--user", "--scope", "--quiet"];
}

/**
 * Internal unified builder. Both `buildSystemdRunPrefix` (run_code) and
 * `buildSystemdRunPrefixExec` (exec_profile) compose from this — single
 * source of truth for "header + -p k=v..." emission.
 *
 * Returns [] when systemd-run is unavailable (best-effort: bwrap sandbox
 * still applies, only the cgroup ceiling is skipped).
 */
function buildSystemdRunPrefixCore(props: Record<string, string | number>): string[] {
  const header = systemdRunHeader();
  if (header.length === 0) return [];
  const out = [...header];
  for (const [key, value] of Object.entries(props)) {
    out.push("-p", `${key}=${value}`);
  }
  return out;
}

/**
 * Build systemd-run prefix for run_code memory limiting (best-effort).
 * Returns empty array when systemd-run is not available.
 */
export function buildSystemdRunPrefix(memoryLimitMb: number): string[] {
  return buildSystemdRunPrefixCore({ MemoryMax: `${memoryLimitMb}M` });
}

/**
 * Build systemd-run prefix for the exec_profile cgroup scope.
 * Uses MemoryHigh (soft reclaim, not OOM-kill), CPUQuota, and TasksMax
 * instead of the run_code MemoryMax hard cap.
 *
 * Returns empty array when systemd-run is not available — the bwrap
 * sandbox still applies; only the cgroup ceiling is best-effort.
 */
export function buildSystemdRunPrefixExec(limits: ExecProfileLimits = EXEC_PROFILE_DEFAULTS): string[] {
  return buildSystemdRunPrefixCore({
    MemoryHigh: `${limits.memoryHighMb}M`,
    CPUQuota: `${limits.cpuQuotaPct}%`,
    TasksMax: limits.tasksMax,
  });
}
