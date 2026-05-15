import { Hono } from "hono";
import { z } from "zod";
import { mcpClient, type McpServerConfig } from "../../services/mcp/mcpClient.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import {
  getAllMcpServerEntries,
  upsertServerOverride,
  patchServerOverride,
  removeServerOverride,
  isBuiltIn,
} from "../../config/mcpServers.js";
import { saveJson } from "../../utils/jsonFileStore.js";
import {
  MCP_TOOLS_PATH,
  getDisabledMcpTools,
  reloadDisabledMcpTools,
  disabledKey,
} from "../../config/mcpToolState.js";

const mcpRoutes = new Hono();

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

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

const mcpServerPatchSchema = z.object({
  enabled: z.boolean().optional(),
  autoReconnect: z.boolean().optional(),
  maxReconnectAttempts: z.number().int().min(0).optional(),
  // `null` is the explicit "revert to transport-derived default" signal;
  // undefined means "leave alone". See patchServerOverride() in
  // mcpServersStore.ts for the delete-key semantics.
  trustAnnotations: z.boolean().nullable().optional(),
  url: z.string().url().optional(),
  command: z.string().min(1).optional(),
  args: z.array(z.string()).optional(),
  env: z.record(z.string()).optional(),
  cwd: z.string().optional(),
});

const mcpToolStatePutSchema = z.object({
  disabled: z.array(z.string().min(1)),
});

// ---------------------------------------------------------------------------
// Runtime connection endpoints (existing)
// ---------------------------------------------------------------------------

// GET /api/mcp/servers — list connected servers + their tools
mcpRoutes.get("/mcp/servers", (c) => {
  const connected = mcpClient.getConnectedServers();
  const tools = mcpClient.getCachedTools();
  const configs = mcpClient.getServerConfigs();
  const configMap = new Map(configs.map((cfg) => [cfg.name, cfg]));
  const disabled = getDisabledMcpTools();

  const servers = connected.map((name) => {
    const cfg = configMap.get(name);
    return {
      name,
      connected: true,
      transport: cfg?.transport,
      url: cfg?.url,
      // trustAnnotations is surfaced so the frontend can render the
      // per-server toggle without a separate /api/mcp/config round-trip.
      // Falls back to undefined when no override is set; the UI renders an
      // indeterminate state in that case.
      trustAnnotations: cfg?.trustAnnotations,
      tools: tools.filter((t) => t.serverName === name).map((t) => ({
        name: t.name,
        description: t.description,
        enabled: !disabled.has(disabledKey(name, t.name)),
      })),
    };
  });

  return c.json(servers);
});

// ---------------------------------------------------------------------------
// Per-tool enable/disable persistence
// ---------------------------------------------------------------------------

/** GET /api/mcp/tools-state — explicit disabled list ("server::tool" keys). */
mcpRoutes.get("/mcp/tools-state", (c) => {
  return c.json({ disabled: [...getDisabledMcpTools()] });
});

/** PUT /api/mcp/tools-state — replace the disabled list. Strips entries
 *  whose SERVER is unknown (deleted from config) so the file doesn't
 *  accumulate ghosts; entries for a *configured* server are preserved
 *  even when that server is currently disconnected, so the user's
 *  preferences survive restarts and network blips. */
mcpRoutes.put("/mcp/tools-state", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }
  const parsed = mcpToolStatePutSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: "Invalid body", details: parsed.error.flatten() },
      400,
    );
  }

  // The "known server" set is derived from the configured-servers list, NOT
  // from the currently-connected pool. A user who disabled a tool on a server
  // that's temporarily offline must not lose that preference on save.
  const knownServers = new Set(getAllMcpServerEntries().map((e) => e.name));
  const cleaned = [...new Set(parsed.data.disabled)].filter((k) => {
    const idx = k.indexOf("::");
    if (idx <= 0) return false;
    return knownServers.has(k.slice(0, idx));
  });

  saveJson(MCP_TOOLS_PATH, { disabled: cleaned });
  reloadDisabledMcpTools();

  return c.json({ disabled: cleaned });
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
      400,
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
      201,
    );
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 502);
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
    return c.json({ error: getErrorMessage(err) }, 502);
  }
});

// ---------------------------------------------------------------------------
// Config persistence endpoints
// ---------------------------------------------------------------------------

/** GET /api/mcp/config — full merged config (all servers + connection status) */
mcpRoutes.get("/mcp/config", (c) => {
  const connected = new Set(mcpClient.getConnectedServers());
  const entries = getAllMcpServerEntries();

  return c.json(
    entries.map((entry) => ({
      ...entry,
      connected: connected.has(entry.name),
      _readonly: isBuiltIn(entry),
    })),
  );
});

/** POST /api/mcp/config — add or update a server override */
mcpRoutes.post("/mcp/config", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }
  const parsed = mcpServerSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: "Invalid server config", details: parsed.error.flatten() },
      400,
    );
  }

  upsertServerOverride(parsed.data);

  try {
    await mcpClient.connect(parsed.data as McpServerConfig);
  } catch {
    // Config persisted even if connection fails
  }

  return c.json(parsed.data, 201);
});

/** PATCH /api/mcp/config/:name — partially update a server override */
mcpRoutes.patch("/mcp/config/:name", async (c) => {
  const name = c.req.param("name");
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }
  const parsed = mcpServerPatchSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      { error: "Invalid patch", details: parsed.error.flatten() },
      400,
    );
  }

  const all = getAllMcpServerEntries();
  const existing = all.find((e) => e.name === name);
  if (!existing) {
    return c.json({ error: `Server "${name}" not found` }, 404);
  }

  patchServerOverride(name, parsed.data);

  // Re-fetch after cache invalidation
  const updatedEntries = getAllMcpServerEntries();
  const updated = updatedEntries.find((e) => e.name === name)!;

  if (updated.enabled !== false) {
    try {
      const { _source: _skip, ...connectConfig } = updated;
      await mcpClient.connect(connectConfig as McpServerConfig);
    } catch {
      // Config persisted even if connection fails
    }
  } else {
    await mcpClient.disconnect(name).catch(() => {});
  }

  return c.json({ name, ...parsed.data });
});

/** DELETE /api/mcp/config/:name — remove override (restore base config) */
mcpRoutes.delete("/mcp/config/:name", async (c) => {
  const name = c.req.param("name");
  const removed = removeServerOverride(name);
  if (!removed) {
    return c.json({ error: `No override found for "${name}"` }, 404);
  }

  await mcpClient.disconnect(name).catch(() => {});

  return c.body(null, 204);
});

export { mcpRoutes };
