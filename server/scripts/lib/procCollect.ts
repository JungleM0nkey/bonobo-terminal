/**
 * Shared `ps`-collection primitives — extracted from
 * `scripts/llama-orphan-watchdog.ts` (Phase 4, Task 4) so
 * `scripts/bonobo-desktop-watchdog.ts` doesn't duplicate them. Generically
 * useful process-collection helpers, not llama-specific (llama-only helpers
 * `liveBackendPids()` / `gpuByPid()` stay in `llama-orphan-watchdog.ts`).
 */
import type { ProcInfo } from "../../src/services/llama/process/orphanWatchdog.js";

export function sh(cmd: string[]): string {
  try {
    const p = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe" });
    return new TextDecoder().decode(p.stdout);
  } catch {
    return "";
  }
}

/** Collect every process as ProcInfo via ps (args last so it may contain spaces). */
export function collectProcs(): ProcInfo[] {
  const out = sh(["ps", "-eo", "pid=,ppid=,rss=,etimes=,args="]);
  const procs: ProcInfo[] = [];
  for (const line of out.split("\n")) {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
    if (!m) continue;
    procs.push({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      rssKb: Number(m[3]),
      ageSec: Number(m[4]),
      command: m[5],
    });
  }
  return procs;
}

/**
 * PIDs that reparent orphans: init (1) plus the `systemd --user` manager(s).
 * A detached dev child commonly reparents to the user manager rather than pid 1.
 */
export function reaperPids(procs: ProcInfo[]): number[] {
  const reapers = [1];
  for (const p of procs) {
    if (/(?:^|\/)systemd\b/.test(p.command) && /--user\b/.test(p.command)) reapers.push(p.pid);
    if (/(?:^|\/)(?:init|systemd)$/.test(p.command.trim())) reapers.push(p.pid); // pid 1 variants
  }
  return reapers;
}
