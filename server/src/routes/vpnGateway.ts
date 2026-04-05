/**
 * VPN Gateway routes — toggle BIGBOX traffic routing through Hetzner VPS.
 *
 * Adds/removes a MikroTik policy routing setup:
 *   1. Forward rule: allow BIGBOX traffic out through wg-hetzner
 *   2. Mangle rule: mark BIGBOX internet-only traffic with VIA_VPS routing mark
 *      (dst-address-list=!LOCAL-NETS excludes LAN/VLAN/tunnel traffic)
 *   3. Route: 0.0.0.0/0 via 10.10.10.2 in routing-table VIA_VPS
 *
 * Prerequisites (one-time, already configured):
 *   - /routing/table VIA_VPS with fib
 *   - /ip/firewall/address-list LOCAL-NETS: 192.168.0.0/16, 10.0.0.0/8, 172.16.0.0/12
 *   - VPS masquerade: iptables -t nat -A POSTROUTING -s 192.168.100.200 -o eth0 -j MASQUERADE
 *
 * Uses the "mikrotik" SSH config alias (CCR2004, 192.168.100.1:2222, key auth).
 */

import { Hono } from "hono";
import { sshManager } from "../services/sshManager.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("vpn-gateway");

export const vpnGatewayRoutes = new Hono();

/** Comment tags used to identify VPN gateway rules on the router. */
const FWD_COMMENT = "VPN-GW: BIGBOX to internet via VPS";
const MANGLE_COMMENT = "VPN-GW: route BIGBOX via Hetzner";
const ROUTE_COMMENT = "VPN-GW: default route via Hetzner";

const SSH_HOST = process.env.VPN_GW_SSH_HOST ?? "mikrotik";
const SSH_TIMEOUT = Number(process.env.VPN_GW_SSH_TIMEOUT_MS) || 10_000;
const CMD_TIMEOUT = Number(process.env.VPN_GW_CMD_TIMEOUT_MS) || 8_000;

/** Network addresses used in MikroTik routing rules. */
const BIGBOX_IP = process.env.VPN_GW_BIGBOX_IP ?? "192.168.100.200";
const VPS_GATEWAY = process.env.VPN_GW_TUNNEL_GATEWAY ?? "10.10.10.2";
const WG_INTERFACE = process.env.VPN_GW_WG_INTERFACE ?? "wg-hetzner";

/** Serialise toggle requests to prevent double-apply races. */
let toggleLock: Promise<unknown> = Promise.resolve();
let toggleQueueDepth = 0;
const MAX_TOGGLE_QUEUE = 2;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Open a short-lived SSH connection to the MikroTik router. */
async function withRouter<T>(fn: (connId: string) => Promise<T>): Promise<T> {
  const connId = await sshManager.connect({
    host: SSH_HOST,
    authMethod: "key",
    timeout: SSH_TIMEOUT,
  });
  try {
    return await fn(connId);
  } finally {
    try { await sshManager.disconnect(connId); } catch { /* best-effort */ }
  }
}

/** Run a RouterOS command and return stdout trimmed. Throws on failure. */
async function routerExec(connId: string, cmd: string): Promise<string> {
  const result = await sshManager.runCommand(connId, cmd, CMD_TIMEOUT);
  const out = result.stdout.trim();
  if (result.exitCode !== 0) {
    const detail = result.stderr.trim() || out;
    throw new Error(`RouterOS command failed (exit ${result.exitCode}): ${detail}`);
  }
  return out;
}

/** Parse a RouterOS count-only result. Throws on unexpected output. */
function parseCount(raw: string): number {
  const n = parseInt(raw, 10);
  if (isNaN(n)) throw new Error(`Unexpected RouterOS count output: "${raw}"`);
  return n;
}

// ---------------------------------------------------------------------------
// GET /api/vpn-gateway/status
// ---------------------------------------------------------------------------

vpnGatewayRoutes.get("/vpn-gateway/status", async (c) => {
  try {
    const active = await withRouter(async (connId) => {
      const count = await routerExec(
        connId,
        `/ip/route/print count-only where comment="${ROUTE_COMMENT}"`,
      );
      return parseCount(count) > 0;
    });
    return c.json({ active });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.error(`VPN gateway status check failed: ${msg}`);
    return c.json({ active: null, error: msg }, 500);
  }
});

// ---------------------------------------------------------------------------
// POST /api/vpn-gateway/toggle
// ---------------------------------------------------------------------------

vpnGatewayRoutes.post("/vpn-gateway/toggle", async (c) => {
  if (toggleQueueDepth >= MAX_TOGGLE_QUEUE) {
    return c.json({ active: null, error: "Too many toggle requests queued" }, 429);
  }
  toggleQueueDepth++;

  // Serialise: wait for any in-flight toggle to finish first
  let resolveLock!: () => void;
  const gate = new Promise<void>((r) => { resolveLock = r; });
  const prev = toggleLock;
  toggleLock = gate;
  await prev.catch(() => {});

  try {
    const result = await withRouter(async (connId) => {
      // Check current state
      const count = await routerExec(
        connId,
        `/ip/route/print count-only where comment="${ROUTE_COMMENT}"`,
      );
      const isActive = parseCount(count) > 0;

      if (isActive) {
        // ── Disable: remove forward rule, mangle, and route ──
        await routerExec(connId, `/ip/firewall/filter/remove [find comment="${FWD_COMMENT}"]`);
        await routerExec(connId, `/ip/firewall/mangle/remove [find comment="${MANGLE_COMMENT}"]`);
        await routerExec(connId, `/ip/route/remove [find comment="${ROUTE_COMMENT}"]`);
        log.info("VPN gateway disabled — removed BIGBOX routing rules");
        return { active: false };
      } else {
        // ── Enable: clean any orphaned rules first (idempotency guard) ──
        try { await routerExec(connId, `/ip/firewall/filter/remove [find comment="${FWD_COMMENT}"]`); } catch { /* none found */ }
        try { await routerExec(connId, `/ip/firewall/mangle/remove [find comment="${MANGLE_COMMENT}"]`); } catch { /* none found */ }

        // ── Add forward rule → mangle → route (with rollback) ──
        const added: string[] = [];
        try {
          // 1. Firewall forward: allow BIGBOX → WireGuard (before "Drop all other forward")
          await routerExec(
            connId,
            `/ip/firewall/filter/add chain=forward src-address=${BIGBOX_IP} out-interface=${WG_INTERFACE} connection-state=new action=accept comment="${FWD_COMMENT}" place-before=[find comment="Drop all other forward"]`,
          );
          added.push("filter");

          // 2. Mangle: mark only internet-bound BIGBOX traffic (exclude local subnets)
          await routerExec(
            connId,
            `/ip/firewall/mangle/add chain=prerouting src-address=${BIGBOX_IP} dst-address-list=!LOCAL-NETS action=mark-routing new-routing-mark=VIA_VPS comment="${MANGLE_COMMENT}"`,
          );
          added.push("mangle");

          // 3. Route: default via VPS tunnel in VIA_VPS routing table
          await routerExec(
            connId,
            `/ip/route/add dst-address=0.0.0.0/0 gateway=${VPS_GATEWAY} routing-table=VIA_VPS comment="${ROUTE_COMMENT}"`,
          );
          added.push("route");
        } catch (err) {
          // Rollback anything we managed to add
          if (added.includes("route")) {
            try { await routerExec(connId, `/ip/route/remove [find comment="${ROUTE_COMMENT}"]`); } catch { /* */ }
          }
          if (added.includes("mangle")) {
            try { await routerExec(connId, `/ip/firewall/mangle/remove [find comment="${MANGLE_COMMENT}"]`); } catch { /* */ }
          }
          if (added.includes("filter")) {
            try { await routerExec(connId, `/ip/firewall/filter/remove [find comment="${FWD_COMMENT}"]`); } catch { /* */ }
          }
          throw err;
        }
        log.info("VPN gateway enabled — BIGBOX traffic routed via Hetzner VPS");
        return { active: true };
      }
    });
    return c.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.error(`VPN gateway toggle failed: ${msg}`);
    return c.json({ active: null, error: msg }, 500);
  } finally {
    toggleQueueDepth--;
    resolveLock();
  }
});
