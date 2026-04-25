/**
 * Port guard utilities — detect and kill stale processes on a TCP port.
 *
 * Extracted from llamaManager.ts to allow standalone reuse.
 * These functions are stateless (no dependency on llamaManager internals).
 */

import { createLogger } from "../../../utils/logger.js";

const log = createLogger("port-guard");

/** Max time to wait for the port to become free after killing a stale process.
 *  Must exceed worst-case NVIDIA GPU memory release time (3-10s). */
export const PORT_FREE_TIMEOUT_MS = 10_000;
export const PORT_FREE_POLL_MS = 200;
/** Grace period between SIGTERM and SIGKILL for GPU memory cleanup (ms). */
export const KILL_GRACE_MS = 6000;

/** Options for tuning killByPort timing (injected by tests). */
export interface KillByPortOptions {
  /** Grace period between SIGTERM and SIGKILL, in ms. Default 6000. */
  graceMs?: number;
}

/** Options for tuning waitForPortFree timing (injected by tests). */
export interface WaitForPortFreeOptions {
  /** Poll interval in ms. Default 200. */
  pollMs?: number;
  /** Overall timeout in ms. Default 10000. */
  timeoutMs?: number;
}

/** Options for ensurePortFree — intersection of kill + wait options. */
export type EnsurePortFreeOptions = KillByPortOptions & WaitForPortFreeOptions;

/** Check if a llama-server is responding on the given port (HTTP /health probe). */
export async function isLlamaPortActive(port: number): Promise<boolean> {
  try {
    await fetch(`http://localhost:${port}/health`, {
      signal: AbortSignal.timeout(1500),
    });
    return true; // got a response — something is there
  } catch {
    return false;
  }
}

/**
 * Find the PID(s) listening on a TCP port.
 * Uses lsof (preferred) or fuser as fallback.
 */
export async function findPidsOnPort(port: number): Promise<number[]> {
  // Try lsof first (reliable PID extraction)
  try {
    const lsof = Bun.spawn(
      ["lsof", "-ti", `tcp:${port}`],
      { stdout: "pipe", stderr: "pipe" },
    );
    const output = await new Response(lsof.stdout).text();
    await lsof.exited;
    const pids = output.trim().split(/\s+/)
      .map((s) => parseInt(s, 10))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (pids.length > 0) return pids;
  } catch {
    // lsof not available
  }

  // Fallback: fuser
  try {
    const fuser = Bun.spawn(
      ["fuser", `${port}/tcp`],
      { stdout: "pipe", stderr: "pipe" },
    );
    const output = await new Response(fuser.stdout).text();
    await fuser.exited;
    return output.trim().split(/\s+/)
      .map((s) => parseInt(s, 10))
      .filter((n) => Number.isFinite(n) && n > 0);
  } catch {
    // fuser not available either
  }

  return [];
}

/**
 * Find and kill all processes listening on the given TCP port.
 * Returns the first PID that was killed, or null if nothing was found.
 */
export async function killByPort(
  port: number,
  { graceMs = KILL_GRACE_MS }: KillByPortOptions = {},
): Promise<number | null> {
  const pids = await findPidsOnPort(port);
  if (pids.length === 0) return null;

  // SIGTERM all discovered PIDs
  for (const p of pids) {
    log.info(`killing stale process ${p} on port ${port}`);
    try { process.kill(p, "SIGTERM"); } catch { /* expected: process already dead */ }
  }

  // Grace period for GPU memory cleanup, then SIGKILL survivors
  await new Promise<void>((r) => setTimeout(r, graceMs));
  for (const p of pids) {
    try {
      process.kill(p, 0); // test if alive
      process.kill(p, "SIGKILL");
      log.info(`SIGKILL sent to stubborn PID ${p}`);
    } catch { /* expected: process already dead */ }
  }

  return pids[0];
}

/**
 * Wait until the port is free, polling every PORT_FREE_POLL_MS.
 * Throws if the port is still in use after PORT_FREE_TIMEOUT_MS.
 */
export async function waitForPortFree(
  port: number,
  {
    pollMs = PORT_FREE_POLL_MS,
    timeoutMs = PORT_FREE_TIMEOUT_MS,
  }: WaitForPortFreeOptions = {},
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await isLlamaPortActive(port))) return;
    await new Promise<void>((r) => setTimeout(r, pollMs));
  }
  throw new Error(
    `Port ${port} still in use after killing stale process — cannot start`,
  );
}

/**
 * Ensure the port is free before spawning. If a stale process is detected,
 * kill it and wait for the port to become available.
 */
export async function ensurePortFree(
  port: number,
  { graceMs, pollMs, timeoutMs }: EnsurePortFreeOptions = {},
): Promise<boolean> {
  if (!(await isLlamaPortActive(port))) return false;

  // Something is on our port that we didn't spawn
  log.warn(`port ${port} is in use — cleaning up stale process`);
  const killed = await killByPort(port, { graceMs });
  if (killed != null) {
    log.info(`killed stale PID ${killed}, waiting for port to free`);
  }
  await waitForPortFree(port, { pollMs, timeoutMs });
  log.info(`port ${port} is now free`);
  return true;
}
