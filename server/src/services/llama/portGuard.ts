/**
 * Port guard utilities — detect and kill stale processes on a TCP port.
 *
 * Extracted from llamaManager.ts to allow standalone reuse.
 * These functions are stateless (no dependency on llamaManager internals).
 */

import { createLogger } from "../../utils/logger.js";

const log = createLogger("port-guard");

/** Max time to wait for the port to become free after killing a stale process.
 *  Must exceed worst-case NVIDIA GPU memory release time (3-10s). */
const PORT_FREE_TIMEOUT_MS = 10_000;
const PORT_FREE_POLL_MS = 200;
/** Grace period between SIGTERM and SIGKILL for GPU memory cleanup (ms). */
const KILL_GRACE_MS = 6000;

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
export async function killByPort(port: number): Promise<number | null> {
  const pids = await findPidsOnPort(port);
  if (pids.length === 0) return null;

  // SIGTERM all discovered PIDs
  for (const p of pids) {
    log.info(`killing stale process ${p} on port ${port}`);
    try { process.kill(p, "SIGTERM"); } catch { /* expected: process already dead */ }
  }

  // Grace period for GPU memory cleanup, then SIGKILL survivors
  await new Promise<void>((r) => setTimeout(r, KILL_GRACE_MS));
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
export async function waitForPortFree(port: number): Promise<void> {
  const deadline = Date.now() + PORT_FREE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (!(await isLlamaPortActive(port))) return;
    await new Promise<void>((r) => setTimeout(r, PORT_FREE_POLL_MS));
  }
  throw new Error(
    `Port ${port} still in use after killing stale process — cannot start`,
  );
}

/**
 * Ensure the port is free before spawning. If a stale process is detected,
 * kill it and wait for the port to become available.
 */
export async function ensurePortFree(port: number): Promise<boolean> {
  if (!(await isLlamaPortActive(port))) return false;

  // Something is on our port that we didn't spawn
  log.warn(`port ${port} is in use — cleaning up stale process`);
  const killed = await killByPort(port);
  if (killed != null) {
    log.info(`killed stale PID ${killed}, waiting for port to free`);
  }
  await waitForPortFree(port);
  log.info(`port ${port} is now free`);
  return true;
}
