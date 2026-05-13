import { buildDevServerBwrap } from "../../config/sandbox/builders/devServerBwrapBuilder.js";
import { observeBindOnPort } from "./bindProbe.js";
import { createPortAllocator, type PortAllocator } from "./portAllocator.js";
import { buildChildEnv } from "./env.js";
import type { RunnerRegistry, RunnerHandle } from "./runnerRegistry.js";
import type { RunConfig } from "./runnerStore.js";

// ---------------------------------------------------------------------------
// Module-level port pool (5170–5269, 100 slots).
// Tests can supply their own allocator via deps.portAllocator.
// ---------------------------------------------------------------------------
const portPool: PortAllocator = createPortAllocator({ start: 5170, end: 5269 });

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface ProjectLike { id: string; cwd: string }

export interface SpawnDeps {
  registry: RunnerRegistry;
  portAllocator?: PortAllocator;
  /** How long to poll for the server to bind before marking it crashed. Default 10 000. */
  bindTimeoutMs?: number;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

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
  const allocator = deps.portAllocator ?? portPool;
  const port = allocator.allocate(config.preferredPort);
  if (port === null) throw new Error("No free preview port in 5170–5269");

  const env = buildChildEnv(config, port);
  const bwrapArgs = buildDevServerBwrap({ cwd: project.cwd });

  // Wrap with setsid so that the entire process tree shares one process group.
  // `process.kill(-setsidPid, signal)` then reaches every descendant.
  const child = Bun.spawn(
    ["setsid", "bwrap", ...bwrapArgs, "bash", "-lc", `exec ${config.command}`],
    { cwd: project.cwd, env, stdio: ["ignore", "pipe", "pipe"] },
  );

  const handle = deps.registry.register({
    configId: config.id,
    setsidPid: child.pid,
    port,
    child: {
      kill: (s) => child.kill(s as any),
      exited: child.exited,
    },
  });

  // Drain stdout/stderr into the ring buffer (fire-and-forget).
  pipePipeToBuffer(child.stdout, handle, "stdout");
  pipePipeToBuffer(child.stderr, handle, "stderr");

  // Probe for TCP bind — marks the runner running or crashed.
  const timeoutMs = deps.bindTimeoutMs ?? 10_000;
  observeBindOnPort(port, timeoutMs).then(ok => {
    if (ok) {
      deps.registry.markRunning(handle.rid);
    } else {
      // Kill the stalled process group before marking crashed so the port is freed.
      try { process.kill(-handle.setsidPid, "SIGTERM"); } catch { /* already gone */ }
      deps.registry.markCrashed(handle.rid, "did-not-bind");
    }
  });

  // When the child exits (for any reason), update status and release the port.
  child.exited.then(code => {
    deps.registry.markExited(handle.rid, code);
    allocator.release(port);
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

  try { process.kill(-h.setsidPid, "SIGTERM"); } catch { /* already gone */ }

  const exited = await Promise.race([
    h.child.exited.then(() => true),
    Bun.sleep(5_000).then(() => false),
  ]);

  if (!exited) {
    try { process.kill(-h.setsidPid, "SIGKILL"); } catch { /* already gone */ }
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

async function pipePipeToBuffer(
  stream: ReadableStream<Uint8Array>,
  handle: RunnerHandle,
  streamName: "stdout" | "stderr",
): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let carry = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      carry += decoder.decode(value, { stream: true });
      let nl = carry.indexOf("\n");
      while (nl >= 0) {
        const line = carry.slice(0, nl);
        carry = carry.slice(nl + 1);
        handle.logBuffer.append({ ts: Date.now(), stream: streamName, line });
        handle.logBuffer.flushSubscribers();
        nl = carry.indexOf("\n");
      }
    }
    // Flush any trailing data without a newline.
    if (carry) {
      handle.logBuffer.append({ ts: Date.now(), stream: streamName, line: carry });
      handle.logBuffer.flushSubscribers();
    }
  } catch {
    // Stream torn down (process exited or bwrap cleaned up).
  }
}
