import { Hono } from "hono";
import { join } from "node:path";
import { SERVER_DATA_DIR } from "../../config/paths.js";
import { loadJson, saveJson } from "../../utils/jsonFileStore.js";
import type { ExternalSource, InfrastructureServer } from "../../config/configProfiles.js";
import { TOOL_CATEGORIES, getCategoryForTool, computeAvailability, computeToggleable, getToolTokenCost } from "../../config/toolDisplay.js";
import { ALL_TOOL_DEFINITIONS } from "../../config/toolDefinitions.js";
import { getDisabledTools, reloadDisabledTools } from "../../config/builtinToolState.js";
import { TOOL_TRIGGERS } from "../../services/tools/toolRouter.js";
import type { EnrichedTool, ToolCatalogResponse } from "../../types/toolDisplay.js";
import { createLogger } from "../../utils/logger.js";
const log = createLogger("toolbox");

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
  // Orphan-name stripping (AC-B12)
  const validNames = new Set(ALL_TOOL_DEFINITIONS.map((t) => t.name));
  const kept = tools.filter((n) => validNames.has(n));
  const dropped = tools.filter((n) => !validNames.has(n));
  if (dropped.length > 0) {
    log.warn(`[toolbox] PUT /toolbox/builtin-tools: dropped ${dropped.length} unknown tool(s): ${dropped.join(", ")}`);
  }
  saveJson(BUILTIN_TOOLS_PATH, { builtinTools: kept });
  reloadDisabledTools();
  return c.json({ ok: true });
});

toolboxRoutes.get("/toolbox/builtin-tools", (c) => {
  const data = loadJson<{ builtinTools: string[] }>(BUILTIN_TOOLS_PATH, { builtinTools: [] });
  return c.json(data);
});

toolboxRoutes.get("/toolbox/tools", async (c) => {
  const disabled = getDisabledTools();
  const triggerInverse = new Map<string, string[]>();
  for (const trigger of TOOL_TRIGGERS) {
    for (const tool of trigger.tools) {
      const existing = triggerInverse.get(tool.name) ?? [];
      if (!existing.includes(trigger.label)) existing.push(trigger.label);
      triggerInverse.set(tool.name, existing);
    }
  }

  const tools: EnrichedTool[] = await Promise.all(ALL_TOOL_DEFINITIONS.map(async (t) => {
    const category = getCategoryForTool(t.name);
    const availability = computeAvailability(t.name);
    return {
      name: t.name,
      title: t.title,
      description: t.description,
      riskTier: t.riskTier,
      category: category.id,
      categoryLabel: category.label,
      triggerKeywords: triggerInverse.get(t.name) ?? [],
      availability,
      inputSchema: t.parameters,
      estimatedTokens: await getToolTokenCost(t.name),
      enabled: !disabled.has(t.name),
      toggleable: computeToggleable(availability),
      deprecated: t.deprecated,
      annotations: t.annotations,
    };
  }));

  const response: ToolCatalogResponse = {
    tools,
    categories: TOOL_CATEGORIES,
    disabledTools: [...disabled],
  };
  return c.json(response);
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
