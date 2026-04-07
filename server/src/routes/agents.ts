import { Hono } from "hono";
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from "fs";
import { dirname } from "path";
import { MELMBOX_HOST } from "../config/networkRegistry.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("agents");

// Agent config persistence file
const OVERRIDES_PATH = new URL("../../data/agent-config.json", import.meta.url).pathname;

// Host URLs (matching what the services use)
const LOCAL_OLLAMA_PORT = Number(process.env.LOCAL_OLLAMA_PORT) || 11434;
const LOCAL_OLLAMA_URL = process.env.LOCAL_OLLAMA_URL ?? `http://localhost:${LOCAL_OLLAMA_PORT}`;
const MELMBOX_OLLAMA_URL = `http://${MELMBOX_HOST}:11434`;

interface AgentDef {
  id: string;
  name: string;
  description: string;
  defaultModel: string;
  host: string;
  hostLabel: string;
  envVar: string;
}

const AGENT_DEFS: AgentDef[] = [
  {
    id: "local-summarizer",
    name: "Local Summarizer",
    description: "Fast context compaction and tool result aging (~100ms)",
    defaultModel: process.env.LOCAL_SUMMARIZER_MODEL ?? "granite4:350m",
    host: LOCAL_OLLAMA_URL,
    hostLabel: "Local Ollama",
    envVar: "LOCAL_SUMMARIZER_MODEL",
  },
  {
    id: "embeddings",
    name: "Embeddings",
    description: "Semantic search, memory, and context relevance scoring",
    defaultModel: process.env.EMBEDDING_MODEL ?? "argus-ai/pplx-embed-v1-0.6b:q8_0",
    host: MELMBOX_OLLAMA_URL,
    hostLabel: "melmbox",
    envVar: "EMBEDDING_MODEL",
  },
  {
    id: "research-agent",
    name: "Research Agent",
    description: "Autonomous web research with search and scrape loops",
    defaultModel: process.env.RESEARCH_AGENT_MODEL ?? "qwen3:1.7b",
    host: LOCAL_OLLAMA_URL,
    hostLabel: "Local Ollama",
    envVar: "RESEARCH_AGENT_MODEL",
  },
  {
    id: "research-agent-fallback",
    name: "Research Fallback",
    description: "GPU-accelerated research when local model unavailable",
    defaultModel: process.env.RESEARCH_AGENT_MELMBOX_MODEL ?? "qwen3:8b-q4_K_M",
    host: MELMBOX_OLLAMA_URL,
    hostLabel: "melmbox",
    envVar: "RESEARCH_AGENT_MELMBOX_MODEL",
  },
  {
    id: "vision",
    name: "Vision Agent",
    description: "Image analysis and OCR for non-vision primary models",
    defaultModel: process.env.VISION_MODEL ?? "gemma3:4b",
    host: MELMBOX_OLLAMA_URL,
    hostLabel: "melmbox",
    envVar: "VISION_MODEL",
  },
  {
    id: "remote-summarizer",
    name: "Remote Summarizer",
    description: "Conversation compaction fallback (melmbox GPU)",
    defaultModel: process.env.SUMMARIZER_MODEL ?? "qwen3:8b-q4_K_M",
    host: MELMBOX_OLLAMA_URL,
    hostLabel: "melmbox",
    envVar: "SUMMARIZER_MODEL",
  },
];

// --- Persistence ---

function loadOverrides(): Record<string, string> {
  try {
    if (existsSync(OVERRIDES_PATH)) {
      return JSON.parse(readFileSync(OVERRIDES_PATH, "utf-8"));
    }
  } catch (err) {
    log.warn(`Failed to load agent config: ${err}`);
  }
  return {};
}

function saveOverrides(overrides: Record<string, string>): void {
  try {
    const dir = dirname(OVERRIDES_PATH);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const tmp = OVERRIDES_PATH + ".tmp";
    writeFileSync(tmp, JSON.stringify(overrides, null, 2));
    renameSync(tmp, OVERRIDES_PATH);
  } catch (err) {
    log.warn(`Failed to save agent config: ${err}`);
  }
}

// --- Status probing ---

async function checkModelAvailable(host: string, model: string): Promise<boolean> {
  try {
    const res = await fetch(`${host}/api/show`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: model }),
      signal: AbortSignal.timeout(3000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// --- Routes ---

export const agentRoutes = new Hono();

// GET /api/agents — list all agents with live status
agentRoutes.get("/agents", async (c) => {
  const overrides = loadOverrides();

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

  try {
    const res = await fetch(`${host}/api/tags`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return c.json({ models: [] });
    const data = (await res.json()) as { models?: Array<{ name: string; size?: number }> };
    const models = (data.models ?? [])
      .map((m) => ({ name: m.name, size: m.size ?? 0 }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return c.json({ models });
  } catch {
    return c.json({ models: [] });
  }
});

// PUT /api/agents/:id — update model for an agent
agentRoutes.put("/agents/:id", async (c) => {
  const id = c.req.param("id");
  const def = AGENT_DEFS.find((d) => d.id === id);
  if (!def) return c.json({ error: "Unknown agent" }, 404);

  const body = await c.req.json<{ model?: string }>();
  const overrides = loadOverrides();

  if (body.model && body.model !== def.defaultModel) {
    overrides[id] = body.model;
  } else {
    delete overrides[id];
  }

  saveOverrides(overrides);
  log.info(`Agent ${id} model set to: ${body.model ?? def.defaultModel}`);
  return c.json({ ok: true });
});

// DELETE /api/agents/:id — reset agent to default model
agentRoutes.delete("/agents/:id", async (c) => {
  const id = c.req.param("id");
  const overrides = loadOverrides();
  delete overrides[id];
  saveOverrides(overrides);
  return c.json({ ok: true });
});
