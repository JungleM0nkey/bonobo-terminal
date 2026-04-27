import { Hono } from "hono";
import {
  AGENT_DEFS,
  getAgentOverrides,
  saveAgentOverride,
  resetAgentOverride,
  checkModelAvailable,
  discoverOllamaModels,
} from "../../../services/agents/agentConfigService.js";

// --- Routes ---

export const agentRoutes = new Hono();

// GET /api/agents — list all agents with live status
agentRoutes.get("/agents", async (c) => {
  const overrides = getAgentOverrides();

  const agents = await Promise.all(
    AGENT_DEFS.map(async (def) => {
      const model = overrides[def.id] ?? def.defaultModel;
      const online = await checkModelAvailable(def.host, model);
      return {
        id: def.id,
        name: def.name,
        description: def.description,
        model,
        defaultModel: def.defaultModel,
        host: def.host,
        hostLabel: def.hostLabel,
        status: online ? "online" : "offline",
        envVar: def.envVar,
        changed: overrides[def.id] !== undefined,
      };
    })
  );

  return c.json({ agents });
});

// GET /api/agents/ollama-models — list available models from an Ollama host
agentRoutes.get("/agents/ollama-models", async (c) => {
  const host = c.req.query("host");
  if (!host) return c.json({ models: [] });

  const models = await discoverOllamaModels(host);
  return c.json({ models });
});

// PUT /api/agents/:id — update model for an agent
agentRoutes.put("/agents/:id", async (c) => {
  const id = c.req.param("id");
  const def = AGENT_DEFS.find((d) => d.id === id);
  if (!def) return c.json({ error: "Unknown agent" }, 404);

  const body = await c.req.json<{ model?: string }>();
  saveAgentOverride(id, body.model ?? def.defaultModel);
  return c.json({ ok: true });
});

// DELETE /api/agents/:id — reset agent to default model
agentRoutes.delete("/agents/:id", async (c) => {
  const id = c.req.param("id");
  resetAgentOverride(id);
  return c.json({ ok: true });
});
