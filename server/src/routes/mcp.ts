import { Hono } from "hono";
import { z } from "zod";
import { mcpClient, type McpServerConfig } from "../services/mcp/mcpClient.js";
import { getErrorMessage } from "../utils/errorMessage.js";

const mcpRoutes = new Hono();

const mcpServerBase = {
  name: z.string().min(1),
  enabled: z.boolean().optional(),
  autoReconnect: z.boolean().optional(),
  maxReconnectAttempts: z.number().int().min(0).optional(),
};

const mcpServerSchema = z.discriminatedUnion("transport", [
  z.object({
    ...mcpServerBase,
    transport: z.literal("sse"),
    url: z.string().url(),
  }),
  z.object({
    ...mcpServerBase,
    transport: z.literal("streamable-http"),
    url: z.string().url(),
  }),
  z.object({
    ...mcpServerBase,
    transport: z.literal("stdio"),
    command: z.string().min(1),
    args: z.array(z.string()).optional(),
    env: z.record(z.string()).optional(),
    cwd: z.string().optional(),
  }),
]);

// GET /api/mcp/servers — list all configured servers + connection status
mcpRoutes.get("/mcp/servers", (c) => {
  const connected = mcpClient.getConnectedServers();
  const tools = mcpClient.getCachedTools();
  const configs = mcpClient.getServerConfigs();
  const configMap = new Map(configs.map((cfg) => [cfg.name, cfg]));

  const servers = connected.map((name) => {
    const cfg = configMap.get(name);
    return {
      name,
      connected: true,
      transport: cfg?.transport,
      url: cfg?.url,
      tools: tools.filter((t) => t.serverName === name).map((t) => ({
        name: t.name,
        description: t.description,
      })),
    };
  });

  return c.json(servers);
});

// POST /api/mcp/servers — connect to a new MCP server
mcpRoutes.post("/mcp/servers", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }
  const parsed = mcpServerSchema.safeParse(body);

  if (!parsed.success) {
    return c.json(
      { error: "Invalid config", details: parsed.error.flatten() },
      400
    );
  }

  try {
    await mcpClient.connect(parsed.data as McpServerConfig);
    const tools = mcpClient.getCachedTools(parsed.data.name);
    return c.json(
      {
        name: parsed.data.name,
        connected: true,
        tools: tools.map((t) => ({ name: t.name, description: t.description })),
      },
      201
    );
  } catch (err) {
    return c.json(
      { error: getErrorMessage(err) },
      502
    );
  }
});

// DELETE /api/mcp/servers/:name — disconnect a server
mcpRoutes.delete("/mcp/servers/:name", async (c) => {
  const name = c.req.param("name");
  if (!mcpClient.isConnected(name)) {
    return c.json({ error: "Not connected" }, 404);
  }
  await mcpClient.disconnect(name);
  return c.body(null, 204);
});

// POST /api/mcp/servers/:name/test — test connectivity + list tools
mcpRoutes.post("/mcp/servers/:name/test", async (c) => {
  const name = c.req.param("name");
  if (!mcpClient.isConnected(name)) {
    return c.json({ error: "Not connected" }, 404);
  }

  try {
    const tools = await mcpClient.listTools(name);
    return c.json({
      status: "ok",
      tools: tools.map((t) => ({ name: t.name, description: t.description })),
    });
  } catch (err) {
    return c.json(
      { error: getErrorMessage(err) },
      502
    );
  }
});

export { mcpRoutes };
