import {
  buildSystemdRunPrefixExec,
  DEV_SERVER_DEFAULTS,
  getProbeState,
  probeBwrap,
  type ExecProfileLimits,
} from "../../config/sandboxPolicy.js";
import { buildDevServerBwrap } from "../../config/sandbox/builders/devServerBwrapBuilder.js";
import { createLogger } from "../../utils/logger.js";
import { observeBindOnPort } from "./bindProbe.js";
import { createPortAllocator, type PortAllocator } from "./portAllocator.js";
import { buildChildEnv } from "./env.js";
import { createCgroupOomMonitor, type OomMonitor } from "./cgroupOomMonitor.js";
import { createExitCodeScanner } from "./exitCodeScanner.js";
import type { RunnerRegistry, RunnerHandle } from "./runnerRegistry.js";
import type { RunConfig } from "./runnerStore.js";

const log = createLogger("runnerSpawner");

// ---------------------------------------------------------------------------
// Module-level port pool (5170–5269, 100 slots).
// Tests can supply their own allocator via deps.portAllocator.
// ---------------------------------------------------------------------------
const portPool: PortAllocator = createPortAllocator({ start: 5170, end: 5269 });

/** Sentinel emitted on the first stdout line so the spawner can recover the
 *  setsid session leader's PID even when systemd-run sits between Bun.spawn
 *  and the bash invocation (in which case `child.pid` is systemd-run's, not
 *  the process-group leader's). The shell strips this line before any user
 *  output, so it never reaches the log buffer. */
const PGID_SENTINEL = "__BONOBO_DEVSERVER_PGID__";

let warnedNoCgroup = false;

/**
 * Typed error thrown by `startRunner` when the bwrap binary isn't available
 * on PATH. The route handler translates this to HTTP 503 "Sandbox unavailable"
 * so the operator gets a clear actionable message instead of a raw ENOENT.
 */
export class SandboxUnavailableError extends Error {
  readonly code = "SANDBOX_UNAVAILABLE";
  constructor(message: string) {
    super(message);
    this.name = "SandboxUnavailableError";
  }
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface ProjectLike { id: string; cwd: string }

export interface SpawnDeps {
  registry: RunnerRegistry;
  portAllocator?: PortAllocator;
  /** How long to poll for the server to bind before marking it crashed. Default 10 000. */
  bindTimeoutMs?: number;
  /** @internal Test injection — overrides the bwrap availability probe. */
  bwrapProbe?: () => Promise<boolean>;
}

export interface BuildSpawnArgvOpts {
  cwd: string;
  command: string;
  /** Override cgroup limits. Defaults to DEV_SERVER_DEFAULTS. */
  limits?: ExecProfileLimits;
  /** When true, prepend `systemd-run --user --scope ...`. When false,
   *  emit bare `setsid bwrap …` (fallback path; operator gets a warning). */
  withSystemdRun: boolean;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Pure builder for the runner's spawn argv. Extracted so unit tests can
 * exercise the shape without spawning real processes.
 *
 * Shape (with systemd-run available):
 *   systemd-run --user --scope --quiet
 *     -p MemoryHigh=4096M -p CPUQuota=400% -p TasksMax=2048
 *     setsid bash -c '<sentinel-emit>; exec bwrap … bash -lc "exec <cmd>"'
 *
 * Shape without systemd-run:
 *   setsid bash -c '<sentinel-emit>; exec bwrap … bash -lc "exec <cmd>"'
 *
 * The outer `setsid` always exists so `kill(-pgid, sig)` can fan out to the
 * entire process tree. The sentinel emit on stdout lets the spawner recover
 * the session leader's PID one level deeper than `child.pid`.
 */
export function buildSpawnArgv(opts: BuildSpawnArgvOpts): string[] {
  const limits = opts.limits ?? DEV_SERVER_DEFAULTS;
  const bwrapArgs = buildDevServerBwrap({ cwd: opts.cwd });

  // Single bash -c payload: first line emits the PGID sentinel, second line
  // execs bwrap (the trailing `exec` replaces the bash process so the
  // setsid session leader is bwrap's parent and `$$` we just emitted IS
  // the session/group leader's PID).
  const innerCmd = opts.command.replace(/'/g, `'\\''`);
  const shellScript =
    `echo "${PGID_SENTINEL}=$$"; ` +
    `exec bwrap ${bwrapArgs.map(shellQuote).join(" ")} ` +
    `bash -lc 'exec ${innerCmd}'`;

  const setsidArgv = ["setsid", "bash", "-c", shellScript];

  if (!opts.withSystemdRun) return setsidArgv;

  const prefix = buildSystemdRunPrefixExec(limits);
  // Defensive: if the prefix builder returns [] (probe said no user manager),
  // skip the wrap rather than spawn a bare `setsid` that the caller already
  // would have produced via withSystemdRun=false.
  if (prefix.length === 0) return setsidArgv;
  return [...prefix, ...setsidArgv];
}

/**
 * Spawn a sandboxed dev-server process for the given RunConfig.
 * Returns the RunnerHandle immediately (status="starting"); the caller can
 * await `registry.waitForStatus(rid, "running", …)` for readiness.
 */
export async function startRunner(
  config: RunConfig,
  project: ProjectLike,
  deps: SpawnDeps,
): Promise<RunnerHandle> {
  // Probe bwrap up front so ENOENT becomes a typed, actionable error rather
  // than a raw Bun.spawn failure deep inside the child. The cached probe
  // result is preferred (zero-cost); we only invoke the live probe when the
  // cache hasn't been populated yet OR a test injection overrides it.
  await assertBwrapAvailable(deps);

  const allocator = deps.portAllocator ?? portPool;
  const port = allocator.allocate(config.preferredPort);
  if (port === null) throw new Error("No free preview port in 5170–5269");

  const env = buildChildEnv(config, port);
  const withSystemdRun = systemdRunUsable();
  if (!withSystemdRun) maybeWarnNoCgroup();

  // systemd-run --user needs to reach the user systemd bus, which lives at
  // ${XDG_RUNTIME_DIR}/bus referenced via DBUS_SESSION_BUS_ADDRESS. Both are
  // stripped by buildChildEnv (allowlist hygiene), so re-inject them here
  // when systemd-run will actually run. The bwrap sandbox inherits them but
  // the dev server doesn't care — the socket path is a per-user unix socket
  // outside the sandbox's bind mounts and harmless if simply visible as a string.
  if (withSystemdRun) {
    const xdg = process.env.XDG_RUNTIME_DIR;
    const dbus = process.env.DBUS_SESSION_BUS_ADDRESS;
    if (xdg) env.XDG_RUNTIME_DIR = xdg;
    if (dbus) env.DBUS_SESSION_BUS_ADDRESS = dbus;
  }

  const argv = buildSpawnArgv({
    cwd: project.cwd,
    command: config.command,
    withSystemdRun,
  });

  const child = Bun.spawn(argv, {
    cwd: project.cwd,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });

  // Recover the setsid session-leader PID from the first stdout line. Until
  // we have it, fall back to child.pid (systemd-run's PID), which is still
  // a valid kill target — just not the PGID for fan-out kills.
  const pgidPromise = readPgidSentinel(child.stdout as ReadableStream<Uint8Array>);

  const handle = deps.registry.register({
    configId: config.id,
    setsidPid: child.pid,
    port,
    child: {
      kill: (s) => child.kill(s as any),
      exited: child.exited,
    },
  });

  // Cgroup OOM monitor — only meaningful when systemd-run wrapped the child.
  // Created AFTER the PGID sentinel resolves so the cgroup path resolution
  // uses the real session-leader PID (belt-and-suspenders: both PIDs share
  // the same scope, but this avoids a race against the kernel writing the
  // .scope dir). The monitor is a graceful no-op when the cgroup isn't
  // resolvable (cgroup v1 host, no systemd-run wrap, etc.).
  let oomMonitor: OomMonitor | null = null;

  // Once the sentinel arrives, swap in the real PGID so kill(-pgid) reaches
  // the bwrap-rooted process tree. Drain the rest of stdout into the log
  // buffer in the same async chain so we don't miss the first user line.
  pgidPromise.then(({ pgid, remainderReader }) => {
    if (pgid > 0) {
      handle.setsidPid = pgid;
    } else if (withSystemdRun) {
      // Sentinel never arrived → systemd-run may have rejected the scope
      // before exec'ing. handle.setsidPid stays at child.pid (systemd-run's
      // PID); a non-PGID kill still terminates the wrapper, which propagates
      // SIGTERM down via --die-with-parent on the bwrap side.
      log.warn(`runner ${handle.rid}: pgid sentinel missing; using wrapper PID for kill`);
    }
    if (withSystemdRun) {
      oomMonitor = createCgroupOomMonitor(handle.setsidPid, (info) => {
        log.warn(`runner ${handle.rid}: OOM kill detected (count=${info.count}, cgroup=${info.cgroupPath})`);
        deps.registry.markCrashed(handle.rid, "OOM kill", 137);
      });
    }
    pipeRemainderToBuffer(remainderReader, handle, "stdout");
  }).catch(() => {
    // Stream torn down before sentinel arrived (process exited fast).
  });

  pipePipeToBuffer(child.stderr, handle, "stderr");

  // Watch log lines for missing-dependency signals and push install-command
  // suggestions onto the handle. Disposed when the child exits.
  const scanner = createExitCodeScanner(
    handle.logBuffer,
    config.framework,
    (s) => {
      handle.suggestions.push(s);
      handle.suggestionEvents.emit("suggestion", s);
    },
  );

  // Probe for TCP bind — marks the runner running or crashed.
  const timeoutMs = deps.bindTimeoutMs ?? 10_000;
  observeBindOnPort(port, timeoutMs).then(ok => {
    if (ok) {
      deps.registry.markRunning(handle.rid);
    } else {
      // Kill the stalled process group before marking crashed so the port is freed.
      killGroup(handle.setsidPid, "SIGTERM");
      deps.registry.markCrashed(handle.rid, "did-not-bind");
    }
  });

  // When the child exits (for any reason), update status, release the port,
  // and dispose the OOM monitor + exit-code scanner so we stop polling a dead
  // cgroup and stop watching a closed log buffer.
  child.exited.then(code => {
    deps.registry.markExited(handle.rid, code);
    allocator.release(port);
    oomMonitor?.dispose();
    scanner.dispose();
  });

  return handle;
}

/**
 * Gracefully stop a running runner. Sends SIGTERM; escalates to SIGKILL
 * after a 5-second grace period if the process hasn't exited.
 */
export async function stopRunner(rid: string, deps: SpawnDeps): Promise<void> {
  const h = deps.registry.get(rid);
  if (!h) return;

  killGroup(h.setsidPid, "SIGTERM");

  const exited = await Promise.race([
    h.child.exited.then(() => true),
    Bun.sleep(5_000).then(() => false),
  ]);

  if (!exited) {
    killGroup(h.setsidPid, "SIGKILL");
    await h.child.exited;
  }
}

/**
 * Stop the existing runner and start a fresh one with the same (or updated) config.
 */
export async function restartRunner(
  rid: string,
  config: RunConfig,
  project: ProjectLike,
  deps: SpawnDeps,
): Promise<RunnerHandle> {
  await stopRunner(rid, deps);
  deps.registry.unregister(rid);
  return startRunner(config, project, deps);
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** True when the cached sandbox probe says `systemd-run --user --scope`
 *  works on this host. Mirrors the gate used in `systemdRun.ts`. */
function systemdRunUsable(): boolean {
  const probe = getProbeState();
  return probe.systemdRun === true && probe.systemdRunUserMode === true;
}

/**
 * Ensure bwrap is available before spawning. Reads the cached probe state
 * first (zero-cost); if the cache hasn't been populated yet, runs the live
 * probe. Throws `SandboxUnavailableError` when bwrap can't be found —
 * `projectRunnerRoutes` translates that to HTTP 503.
 */
async function assertBwrapAvailable(deps: SpawnDeps): Promise<void> {
  if (deps.bwrapProbe) {
    if (await deps.bwrapProbe()) return;
    throw new SandboxUnavailableError(SANDBOX_UNAVAILABLE_MSG);
  }
  const cached = getProbeState();
  if (cached.bwrap === true) return;
  if (cached.bwrap === false) {
    throw new SandboxUnavailableError(SANDBOX_UNAVAILABLE_MSG);
  }
  // Probe not yet run — invoke the live probe.
  const ok = await probeBwrap();
  if (!ok) throw new SandboxUnavailableError(SANDBOX_UNAVAILABLE_MSG);
}

const SANDBOX_UNAVAILABLE_MSG =
  "bwrap not found on PATH — install bubblewrap to start runners. " +
  "(apt: bubblewrap, dnf: bubblewrap, nixos: bubblewrap)";

/** POSIX shell-quote a single argv element so it survives a `bash -c` round
 *  trip. Wraps in single quotes and escapes embedded single quotes. */
function shellQuote(s: string): string {
  if (/^[A-Za-z0-9_\-.,:\/=+@%]+$/.test(s)) return s;
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** Send a signal to a process group, swallowing ESRCH (already gone).
 *  Negative PID = whole group. */
function killGroup(pgid: number, sig: NodeJS.Signals): void {
  try { process.kill(-pgid, sig); } catch { /* already gone */ }
}

interface PgidReadResult {
  pgid: number;
  remainderReader: MinimalReader;
}

/** Structural subset of ReadableStreamDefaultReader we actually use. Bun's
 *  `getReader()` returns the `node:stream/web` variant while `lib.dom` ships
 *  a DOM variant with a `readMany` member — typing the helper structurally
 *  sidesteps the cross-lib mismatch. */
interface MinimalReader {
  read(): Promise<{ done: false; value: Uint8Array } | { done: true; value?: undefined }>;
}

/**
 * Consume bytes from stdout until we see the first newline, parse the
 * sentinel line, and return the parsed PGID + the reader so the caller
 * can pipe the rest into the log buffer.
 *
 * Returns pgid=0 if the sentinel never arrives (process exited too fast,
 * sandbox blew up, etc.) — caller falls back to child.pid.
 */
async function readPgidSentinel(stream: ReadableStream<Uint8Array>): Promise<PgidReadResult> {
  const reader: MinimalReader = stream.getReader() as unknown as MinimalReader;
  const decoder = new TextDecoder();
  let buf = "";
  // Bound the wait: if 2s pass without the sentinel, give up and return the
  // partial buffer to the log pipe. Prevents a stuck reader on stdout-less
  // commands.
  const start = Date.now();
  while (Date.now() - start < 2_000) {
    const { done, value } = await reader.read();
    if (done) return { pgid: 0, remainderReader: reader };
    buf += decoder.decode(value as Uint8Array, { stream: true });
    const nl = buf.indexOf("\n");
    if (nl >= 0) {
      const line = buf.slice(0, nl);
      const rest = buf.slice(nl + 1);
      const m = line.match(new RegExp(`${PGID_SENTINEL}=(\\d+)`));
      const pgid = m ? Number(m[1]) : 0;
      // Re-inject any non-sentinel content we already buffered.
      return { pgid, remainderReader: prependReader(reader, rest) };
    }
  }
  return { pgid: 0, remainderReader: prependReader(reader, buf) };
}

/** Wrap a reader so the next .read() yields `prefix` (if any) before
 *  resuming the underlying stream. */
function prependReader(reader: MinimalReader, prefix: string): MinimalReader {
  if (!prefix) return reader;
  let prefixSent = false;
  return {
    async read() {
      if (!prefixSent) {
        prefixSent = true;
        return { done: false, value: new TextEncoder().encode(prefix) };
      }
      return reader.read();
    },
  };
}

async function pipeRemainderToBuffer(
  reader: MinimalReader,
  handle: RunnerHandle,
  streamName: "stdout" | "stderr",
): Promise<void> {
  const decoder = new TextDecoder();
  let carry = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      carry += decoder.decode(value as Uint8Array, { stream: true });
      let nl = carry.indexOf("\n");
      while (nl >= 0) {
        const line = carry.slice(0, nl);
        carry = carry.slice(nl + 1);
        handle.logBuffer.append({ ts: Date.now(), stream: streamName, line });
        handle.logBuffer.flushSubscribers();
        nl = carry.indexOf("\n");
      }
    }
    if (carry) {
      handle.logBuffer.append({ ts: Date.now(), stream: streamName, line: carry });
      handle.logBuffer.flushSubscribers();
    }
  } catch {
    // Stream torn down.
  }
}

async function pipePipeToBuffer(
  stream: ReadableStream<Uint8Array>,
  handle: RunnerHandle,
  streamName: "stdout" | "stderr",
): Promise<void> {
  return pipeRemainderToBuffer(stream.getReader() as unknown as MinimalReader, handle, streamName);
}

/** @internal Test-only — reset the one-shot "no cgroup" warning latch so
 *  consecutive tests can assert the warning fires. */
export function _resetSpawnerWarnLatchForTest(): void {
  warnedNoCgroup = false;
}

/**
 * Emit a one-shot operator warning when the systemd-run --user --scope
 * gate is unusable, so cgroup caps aren't enforced for this dev-server.
 * Idempotent across calls — exported for unit-test assertions.
 */
export function maybeWarnNoCgroup(): boolean {
  if (warnedNoCgroup) return false;
  warnedNoCgroup = true;
  log.warn(
    "systemd-run --user --scope unavailable — project dev-server cgroup caps " +
    "(MemoryHigh=4G, CPUQuota=400%, TasksMax=2048) NOT enforced. " +
    "Enable user lingering (`loginctl enable-linger`) to activate cgroup limits.",
  );
  return true;
}
