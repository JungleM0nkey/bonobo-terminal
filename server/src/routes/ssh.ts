import { Hono } from "hono";
import { sshManager } from "../services/sshManager.js";
import { sshConfigParser } from "../services/sshConfigParser.js";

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
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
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
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});

// GET /api/ssh/tunnels — list active SSH tunnels
sshRoutes.get("/ssh/tunnels", (c) => {
  try {
    const tunnels = sshManager.listTunnels();
    return c.json(tunnels);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});

// DELETE /api/ssh/tunnels/:id — close a tunnel
sshRoutes.delete("/ssh/tunnels/:id", async (c) => {
  const id = c.req.param("id");
  try {
    await sshManager.closeTunnel(id);
    return c.body(null, 204);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});

// GET /api/ssh/hosts — list SSH config hosts
sshRoutes.get("/ssh/hosts", async (c) => {
  try {
    const hosts = await sshConfigParser.listHosts();
    return c.json(hosts);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});

export { sshRoutes };
