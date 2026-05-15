/**
 * Lightweight HTTP and host health probes.
 *
 * Shared by systemInfo.ts and generateNetworkDiagram.ts to avoid duplicating
 * the same fetch-with-timeout probe logic.
 */

import type { Host } from "../services/hosts/types.js";
import { HOST_LOCAL_ID } from "../services/hosts/seedHostLocal.js";
import { sshManager } from "../services/ssh/sshManager.js";

const DEFAULT_TIMEOUT_MS = 3000;

/**
 * Probe an HTTP endpoint. Returns true if reachable (2xx or 405 for MCP
 * StreamableHTTP servers that reject GET).
 */
export async function probeHttp(
  hostname: string,
  port: number,
  path: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<boolean> {
  try {
    const res = await fetch(`http://${hostname}:${port}${path}`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.ok || res.status === 405;
  } catch {
    return false;
  }
}

/**
 * Probe a Host. Checks the first service with a healthPath, falling back
 * to an active SSH connection check.
 */
export async function probeHost(host: Host, timeoutMs?: number): Promise<boolean> {
  if (host.id === HOST_LOCAL_ID) return true;

  const probeable = host.services.find((s) => s.healthPath);
  if (probeable) {
    return probeHttp(host.hostname, probeable.port, probeable.healthPath!, timeoutMs);
  }

  // Fall back to SSH connection check
  const conns = sshManager.listConnections();
  return conns.some(
    (c) => c.state === "connected" && (c.host === host.id || c.hostname === host.hostname),
  );
}

/**
 * Probe a single service by its health path.
 * Returns false if the service has no healthPath configured.
 */
export async function probeService(
  hostname: string,
  port: number,
  healthPath?: string,
  timeoutMs?: number,
): Promise<boolean> {
  if (!healthPath) return false;
  return probeHttp(hostname, port, healthPath, timeoutMs);
}
