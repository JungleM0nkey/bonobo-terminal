import { Hono } from "hono";
import { connect } from "node:net";
import { sshManager } from "../../services/ssh/sshManager.js";
import { sshConfigParser } from "../../services/ssh/sshConfigParser.js";
import { getErrorMessage } from "../../utils/errorMessage.js";

const sshRoutes = new Hono();

// GET /api/ssh/connections — list active SSH connections
sshRoutes.get("/ssh/connections", (c) => {
  try {
    const connections = sshManager.listConnections();
    return c.json(
      connections.map((conn) => ({
        id: conn.id,
        host: conn.host,
        hostname: conn.hostname,
        port: conn.port,
        username: conn.username,
        state: conn.state,
        connectedAt: conn.connectedAt,
        hasJumpHost: conn.hasJumpHost,
      }))
    );
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 500);
  }
});

// DELETE /api/ssh/connections/:id — disconnect
sshRoutes.delete("/ssh/connections/:id", async (c) => {
  const id = c.req.param("id");
  try {
    const conn = sshManager.getConnection(id);
    if (!conn) {
      return c.json({ error: "Not found" }, 404);
    }
    await sshManager.disconnect(id);
    return c.body(null, 204);
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 500);
  }
});

// GET /api/ssh/tunnels — list active SSH tunnels
sshRoutes.get("/ssh/tunnels", (c) => {
  try {
    const tunnels = sshManager.listTunnels();
    return c.json(tunnels);
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 500);
  }
});

// DELETE /api/ssh/tunnels/:id — close a tunnel
sshRoutes.delete("/ssh/tunnels/:id", async (c) => {
  const id = c.req.param("id");
  try {
    await sshManager.closeTunnel(id);
    return c.body(null, 204);
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 500);
  }
});

// GET /api/ssh/hosts — list SSH config hosts (legacy, simple string array)
sshRoutes.get("/ssh/hosts", async (c) => {
  try {
    const hosts = await sshConfigParser.listHosts();
    return c.json(hosts);
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 500);
  }
});

// GET /api/ssh/environment — list SSH config hosts with resolved config + reachability
sshRoutes.get("/ssh/environment", async (c) => {
  try {
    const hostNames = await sshConfigParser.listHosts();
    const results = await Promise.all(
      hostNames.map(async (name) => {
        const resolved = await sshConfigParser.resolve(name);
        if (!resolved) return { host: name, hostname: name, port: 22, user: "unknown", reachable: false };
        const reachable = await probePort(resolved.hostname, resolved.port, 2000);
        return {
          host: resolved.host,
          hostname: resolved.hostname,
          port: resolved.port,
          user: resolved.user,
          proxyJump: resolved.proxyJump ?? null,
          reachable,
        };
      }),
    );
    return c.json(results);
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 500);
  }
});

// POST /api/ssh/environment/probe — check if a host:port is reachable
sshRoutes.post("/ssh/environment/probe", async (c) => {
  try {
    const { hostname, port = 22 } = await c.req.json<{ hostname: string; port?: number }>();
    if (!hostname) return c.json({ error: "hostname required" }, 400);
    const reachable = await probePort(hostname, port, 2000);
    return c.json({ reachable });
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 500);
  }
});

/** TCP connect probe with timeout. */
function probePort(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port, timeout: timeoutMs });
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("error", () => { socket.destroy(); resolve(false); });
    socket.once("timeout", () => { socket.destroy(); resolve(false); });
  });
}

export { sshRoutes };
