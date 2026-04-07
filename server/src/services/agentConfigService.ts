/**
 * agentConfigService.ts — Domain logic for sub-agent model configuration.
 *
 * Manages agent definitions, model override persistence, Ollama model
 * discovery, and availability probing.  Extracted from routes/agents.ts
 * so route handlers stay thin HTTP glue.
 */

import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from "fs";
import { dirname } from "path";
import { MELMBOX_HOST } from "../config/networkRegistry.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("agent-config");

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const OVERRIDES_PATH = new URL("../../data/agent-config.json", import.meta.url).pathname;

const LOCAL_OLLAMA_PORT = Number(process.env.LOCAL_OLLAMA_PORT) || 11434;
const LOCAL_OLLAMA_URL = process.env.LOCAL_OLLAMA_URL ?? `http://localhost:${LOCAL_OLLAMA_PORT}`;
const MELMBOX_OLLAMA_URL = `http://${MELMBOX_HOST}:11434`;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AgentDef {
  id: string;
  name: string;
  description: string;
  defaultModel: string;
  host: string;
  hostLabel: string;
  envVar: string;
}

// ---------------------------------------------------------------------------
// Agent definitions
// ---------------------------------------------------------------------------

export const AGENT_DEFS: AgentDef[] = [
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

// ---------------------------------------------------------------------------
// Override persistence
// ---------------------------------------------------------------------------

export function getAgentOverrides(): Record<string, string> {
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

export function saveAgentOverride(agentId: string, model: string): void {
  const def = AGENT_DEFS.find((d) => d.id === agentId);
  if (!def) return;

  const overrides = getAgentOverrides();
  if (model && model !== def.defaultModel) {
    overrides[agentId] = model;
  } else {
    delete overrides[agentId];
  }
  saveOverrides(overrides);
  log.info(`Agent ${agentId} model set to: ${model ?? def.defaultModel}`);
}

export function resetAgentOverride(agentId: string): void {
  const overrides = getAgentOverrides();
  delete overrides[agentId];
  saveOverrides(overrides);
}

// ---------------------------------------------------------------------------
// Ollama probing
// ---------------------------------------------------------------------------

export async function checkModelAvailable(host: string, model: string): Promise<boolean> {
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

export async function discoverOllamaModels(
  host: string,
): Promise<Array<{ name: string; size: number }>> {
  try {
    const res = await fetch(`${host}/api/tags`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { models?: Array<{ name: string; size?: number }> };
    return (data.models ?? [])
      .map((m) => ({ name: m.name, size: m.size ?? 0 }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}
