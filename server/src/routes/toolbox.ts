import { Hono } from "hono";
import { join } from "node:path";
import { SERVER_DATA_DIR } from "../config/paths.js";
import { loadJson, saveJson } from "../utils/jsonFileStore.js";
import type { ExternalSource, InfrastructureServer } from "../config/configProfiles.js";

export const toolboxRoutes = new Hono();

const BUILTIN_TOOLS_PATH = join(SERVER_DATA_DIR, "builtin-tools.json");
const MCP_SOURCES_PATH = join(SERVER_DATA_DIR, "mcp-sources.json");
const INFRASTRUCTURE_PATH = join(SERVER_DATA_DIR, "infrastructure.json");

toolboxRoutes.put("/toolbox/builtin-tools", async (c) => {
  const body = await c.req.json<{ builtinTools?: string[] }>();
  const tools = body.builtinTools ?? [];
  if (!Array.isArray(tools)) {
    return c.json({ error: "builtinTools must be an array" }, 400);
  }
  saveJson(BUILTIN_TOOLS_PATH, { builtinTools: tools });
  return c.json({ ok: true });
});

toolboxRoutes.get("/toolbox/builtin-tools", (c) => {
  const data = loadJson<{ builtinTools: string[] }>(BUILTIN_TOOLS_PATH, { builtinTools: [] });
  return c.json(data);
});

toolboxRoutes.put("/mcp/sources", async (c) => {
  const body = await c.req.json<{ externalSources?: ExternalSource[] }>();
  const sources = body.externalSources ?? [];
  if (!Array.isArray(sources)) {
    return c.json({ error: "externalSources must be an array" }, 400);
  }
  saveJson(MCP_SOURCES_PATH, { externalSources: sources });
  return c.json({ ok: true });
});

toolboxRoutes.get("/mcp/sources", (c) => {
  const data = loadJson<{ externalSources: ExternalSource[] }>(MCP_SOURCES_PATH, { externalSources: [] });
  return c.json(data);
});

toolboxRoutes.put("/infrastructure", async (c) => {
  const body = await c.req.json<{ infrastructure?: InfrastructureServer[] }>();
  const infra = body.infrastructure ?? [];
  if (!Array.isArray(infra)) {
    return c.json({ error: "infrastructure must be an array" }, 400);
  }
  saveJson(INFRASTRUCTURE_PATH, { infrastructure: infra });
  return c.json({ ok: true });
});

toolboxRoutes.get("/infrastructure", (c) => {
  const data = loadJson<{ infrastructure: InfrastructureServer[] }>(INFRASTRUCTURE_PATH, { infrastructure: [] });
  return c.json(data);
});
