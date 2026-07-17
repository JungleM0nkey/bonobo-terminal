/**
 * Orphan watchdog — classify stray llama-server / ik_llama processes.
 *
 * WHY THIS EXISTS
 * ---------------
 * The dev graceful-shutdown path intentionally DETACHES llama-server rather
 * than killing it (bootstrap/shutdown.ts:99-109) so the next dev restart can
 * probe()+reuse a warm server. A hard kill / crash / OOM of the bonobo backend
 * does the same thing involuntarily — the handler never runs. In both cases the
 * llama-server is reparented to init (ppid === 1) and keeps holding RAM + GPU.
 * The only existing reaper is ensurePortFree() on the NEXT spawn to the SAME
 * port, which never fires if the backend stays down or next targets a different
 * preset/port. Those linger as leaks.
 *
 * This module is the pure, testable core: classify a process list into owned /
 * orphaned / external, and decide which orphans are safe to reap. The CLI
 * wrapper (scripts/llama-orphan-watchdog.ts) supplies the ps/nvidia-smi data and
 * performs the actual SIGTERM->grace->SIGKILL reap (mirroring portGuard).
 */

/** A single candidate process, as collected from `ps -eo pid,ppid,rss,etimes,args`. */
export interface ProcInfo {
  pid: number;
  ppid: number;
  /** Resident set size in KiB (the `rss` column from ps). */
  rssKb: number;
  /** Full command line (`args` column). */
  command: string;
  /** Elapsed seconds since the process started (the `etimes` column). Optional. */
  ageSec?: number;
}

export interface ClassifyOptions {
  /** PIDs of currently-live bonobo backend processes (`bun run src/index.ts`). */
  livePids: Set<number> | number[];
  /**
   * PIDs that act as reapers — a process parented here has lost its original
   * spawner. Always includes init (pid 1); on a systemd desktop the CLI also
   * adds the `systemd --user` manager pid, since a detached dev child often
   * reparents to the user manager (a child-subreaper) rather than to pid 1.
   * Defaults to {1} when omitted (keeps the pure logic simple for tests).
   */
  reaperPids?: Set<number> | number[];
}

export interface Classification {
  /** Parented to a live bonobo backend — owned, in use, leave alone. */
  active: ProcInfo[];
  /** Reparented to a reaper (init/systemd) — spawner is gone. Leak candidates. */
  orphaned: ProcInfo[];
  /** Parented to some other live, non-bonobo process — operator-managed, leave alone. */
  external: ProcInfo[];
}

/**
 * Match a command line that is an actual llama-server / ik_llama inference
 * process. Anchored on the known binary names; deliberately excludes a `grep`
 * (or other tool) that merely mentions the name in its arguments.
 */
const LLAMA_BINARY_RE = /(?:^|\/|\s)(?:ik_)?llama(?:-server|\.cpp\/|\b)/i;
const NON_SERVER_TOOLS_RE = /\b(?:grep|rg|ag|pgrep|tail|less|vim?|nano|cat)\b/i;

export function isLlamaServerProc(command: string): boolean {
  if (NON_SERVER_TOOLS_RE.test(command)) return false;
  // Require the llama-server / ik_llama token, not just "llama" anywhere
  // (e.g. an "ollama runner" line must not match).
  return /\b(?:llama-server|ik_llama)\b/i.test(command) ||
    /\bik_llama\.cpp\b/i.test(command) ||
    (LLAMA_BINARY_RE.test(command) && /llama-server/i.test(command));
}

export function classifyLlamaProcs(
  procs: ProcInfo[],
  opts: ClassifyOptions,
): Classification {
  const live = opts.livePids instanceof Set ? opts.livePids : new Set(opts.livePids);
  const reapers = opts.reaperPids
    ? (opts.reaperPids instanceof Set ? opts.reaperPids : new Set(opts.reaperPids))
    : new Set<number>([1]);
  reapers.add(1); // init is always a reaper
  const active: ProcInfo[] = [];
  const orphaned: ProcInfo[] = [];
  const external: ProcInfo[] = [];

  for (const p of procs) {
    if (!isLlamaServerProc(p.command)) continue;
    if (live.has(p.ppid)) active.push(p);
    else if (reapers.has(p.ppid)) orphaned.push(p);
    else external.push(p);
  }
  return { active, orphaned, external };
}

/**
 * Decide which orphans are safe to reap automatically.
 *
 * A ppid===1 llama-server is only an UNAMBIGUOUS leak when no bonobo backend is
 * alive: with a live backend present, the orphan may have been adopted via
 * probe() and is in active use — reaping it would kill a serving model. So when
 * a backend is live we report orphans but return none as auto-reapable; the
 * operator can still force a reap after verifying.
 */
export function reapableOrphans(
  c: Classification,
  liveBackendExists: boolean,
): ProcInfo[] {
  return liveBackendExists ? [] : c.orphaned;
}

/** Sum RSS (KiB) across a process list — for footprint reporting. */
export function totalRssKb(procs: ProcInfo[]): number {
  return procs.reduce((sum, p) => sum + (p.rssKb || 0), 0);
}

/**
 * Keep only processes that have been alive at least `minSec` seconds.
 *
 * Used to age-gate automated reaping: the dev shutdown DETACHES llama-server on
 * purpose so the next restart can reuse it, so a freshly-detached server must
 * NOT be reaped during the normal stop->restart gap. Only orphans idle past the
 * threshold are clearly not reuse candidates. A missing ageSec counts as 0
 * (too young to reap) so unknown-age processes are never auto-killed.
 */
export function olderThan(procs: ProcInfo[], minSec: number): ProcInfo[] {
  return procs.filter((p) => (p.ageSec ?? 0) >= minSec);
}
