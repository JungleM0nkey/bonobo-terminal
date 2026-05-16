/**
 * cgroup v2 OOM-kill monitor for dev-server runners.
 *
 * When a runner is wrapped in `systemd-run --user --scope`, the kernel writes
 * a transient `.scope` unit under `/sys/fs/cgroup/<cgroup-path>/`, including a
 * `memory.events` kv file. The `oom_kill <n>` line increments whenever the
 * kernel OOM-killer reaps a process inside the cgroup. We poll once per second
 * and fire `onOom` on each increment so the registry can mark the runner
 * crashed with exit code 137.
 *
 * If the cgroup path can't be resolved (no systemd-run wrap, cgroup v1 host,
 * /proc/<pid>/cgroup missing, etc.) we log one warning and return a no-op —
 * this monitor MUST NEVER block or throw the spawner path.
 */
import { readFile } from "fs/promises";
import { existsSync } from "fs";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("cgroupOomMonitor");

export interface OomMonitor {
  dispose(): void;
}

export interface OomMonitorPaths {
  /** Path to /proc/<pid>/cgroup. Override in tests. */
  procCgroup?: string;
  /** Direct path to memory.events. If supplied, skips /proc resolution. */
  memoryEvents?: string;
  /** cgroup root mount. Default `/sys/fs/cgroup`. */
  cgroupRoot?: string;
}

export interface CreateCgroupOomMonitorOpts {
  /** Polling interval in ms. Default 1000. */
  intervalMs?: number;
  /** Path overrides for testing. */
  paths?: OomMonitorPaths;
}

let warnedMissingCgroup = false;

/** @internal Test-only — reset the one-shot "cgroup missing" warn latch. */
export function _resetOomMonitorWarnLatchForTest(): void {
  warnedMissingCgroup = false;
}

/**
 * Resolve the `memory.events` path for a given PID by parsing
 * `/proc/<pid>/cgroup`. Returns `null` when:
 *   - /proc/<pid>/cgroup is missing (process gone)
 *   - the line doesn't match the cgroup v2 shape (`0::/...`)
 *   - the resulting `memory.events` file doesn't exist on disk
 */
async function resolveMemoryEventsPath(
  pid: number,
  paths: OomMonitorPaths,
): Promise<string | null> {
  if (paths.memoryEvents) {
    return existsSync(paths.memoryEvents) ? paths.memoryEvents : null;
  }
  const procPath = paths.procCgroup ?? `/proc/${pid}/cgroup`;
  let text: string;
  try {
    text = await readFile(procPath, "utf8");
  } catch {
    return null;
  }
  // cgroup v2 line shape: `0::/user.slice/.../run-uXXXX.scope`
  // We pick the first `0::` line and strip the prefix.
  const v2Line = text.split("\n").find(line => line.startsWith("0::"));
  if (!v2Line) return null;
  const suffix = v2Line.slice("0::".length).trim();
  if (!suffix || !suffix.startsWith("/")) return null;
  const root = paths.cgroupRoot ?? "/sys/fs/cgroup";
  const candidate = `${root}${suffix}/memory.events`;
  return existsSync(candidate) ? candidate : null;
}

/**
 * Parse `oom_kill <n>` from a memory.events kv blob. Returns -1 when missing
 * or unparseable so callers can distinguish "no signal yet" from "0 kills".
 */
function parseOomKill(blob: string): number {
  for (const line of blob.split("\n")) {
    if (line.startsWith("oom_kill ")) {
      const n = Number(line.slice("oom_kill ".length).trim());
      return Number.isFinite(n) ? n : -1;
    }
  }
  return -1;
}

/**
 * Watch a runner's cgroup memory.events for OOM-kill events. Idempotent
 * `dispose()`; safe to call multiple times. Never throws — resolution failure
 * yields a no-op monitor and one warn log.
 */
export function createCgroupOomMonitor(
  setsidPid: number,
  onOom: (info: { count: number; cgroupPath: string }) => void,
  opts: CreateCgroupOomMonitorOpts = {},
): OomMonitor {
  const intervalMs = opts.intervalMs ?? 1000;
  const paths = opts.paths ?? {};

  let disposed = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  let lastSeen = -1;
  let memoryEventsPath: string | null = null;

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  };

  void (async () => {
    try {
      memoryEventsPath = await resolveMemoryEventsPath(setsidPid, paths);
    } catch {
      memoryEventsPath = null;
    }
    if (disposed) return;
    if (!memoryEventsPath) {
      if (!warnedMissingCgroup) {
        warnedMissingCgroup = true;
        log.warn(
          `cgroup memory.events not resolvable for pid=${setsidPid} ` +
          "— OOM-kill detection disabled (expected when systemd-run --user --scope " +
          "is not available on this host).",
        );
      }
      return;
    }

    // Seed the baseline so we only fire on FUTURE increments. If the file is
    // unreadable at this point, leave lastSeen=-1 and let the first poll seed.
    try {
      const seed = await readFile(memoryEventsPath, "utf8");
      const seedCount = parseOomKill(seed);
      if (seedCount >= 0) lastSeen = seedCount;
    } catch {
      // permissions or race — let the poll loop seed on first successful read.
    }

    if (disposed) return;

    timer = setInterval(() => {
      void (async () => {
        if (disposed || !memoryEventsPath) return;
        let blob: string;
        try {
          blob = await readFile(memoryEventsPath, "utf8");
        } catch {
          // cgroup torn down (scope unit released) — process is gone, stop polling.
          dispose();
          return;
        }
        const cur = parseOomKill(blob);
        if (cur < 0) return;
        if (lastSeen < 0) {
          lastSeen = cur;
          return;
        }
        if (cur > lastSeen) {
          lastSeen = cur;
          try {
            onOom({ count: cur, cgroupPath: memoryEventsPath });
          } catch (err) {
            log.warn(`onOom handler threw: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      })();
    }, intervalMs);
  })();

  return { dispose };
}
