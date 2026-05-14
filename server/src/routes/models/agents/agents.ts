import { Hono } from "hono";
import { getCapabilitiesRuntime } from "../../../bootstrap/initCapabilities.js";
import type { CapabilityId } from "../../../services/capabilities/types.js";

/**
 * Legacy AgentsPanel adapter (Phase C, ships for one release).
 *
 * The frontend `AgentsPanel` was written against the pre-capabilities
 * `agent-config.json` schema. To keep that UI working while Phase D builds
 * its replacement (`/api/capabilities/:id/binding`), this route renders the
 * legacy shape on top of the new resolver + stores.
 *
 * The legacy agent id → capability id mapping is fixed here. The historical
 * `research-agent-fallback` entry is intentionally dropped: the resolver
 * merges both research backends into a single `research` capability now.
 */
interface LegacyAgentDef {
  id: string;
  name: string;
  description: string;
  envVar: string;
  defaultModel: string;
  capability: CapabilityId;
}

const LEGACY_AGENTS: LegacyAgentDef[] = [
  {
    id: "vision",
    name: "Vision Agent",
    description: "Image analysis and OCR for non-vision primary models",
    envVar: "VISION_MODEL",
    defaultModel: "gemma3:4b",
    capability: "vision",
  },
  {
    id: "research-agent",
    name: "Research Agent",
    description: "Autonomous web research with search and scrape loops",
    envVar: "RESEARCH_AGENT_MODEL",
    defaultModel: "qwen3:1.7b",
    capability: "research",
  },
  {
    id: "local-summarizer",
    name: "Local Summarizer",
    description: "Fast context compaction and tool result aging (~100ms)",
    envVar: "LOCAL_SUMMARIZER_MODEL",
    defaultModel: "granite4:350m",
    capability: "summarize.fast",
  },
  {
    id: "remote-summarizer",
    name: "Remote Summarizer",
    description: "Conversation compaction fallback (GPU)",
    envVar: "SUMMARIZER_MODEL",
    defaultModel: "qwen3:8b-q4_K_M",
    capability: "summarize",
  },
  {
    id: "embeddings",
    name: "Embeddings",
    description: "Semantic search, memory, and context relevance scoring",
    envVar: "EMBEDDING_MODEL",
    defaultModel: "argus-ai/pplx-embed-v1-0.6b:q8_0",
    capability: "embed",
  },
];

export const agentRoutes = new Hono();

// GET /api/agents — list all agents with live status (legacy shape)
agentRoutes.get("/agents", async (c) => {
  let runtime;
  try {
    runtime = getCapabilitiesRuntime();
  } catch {
    // Subsystem not initialized (no env vars + no hosts.json).
    return c.json({ agents: [] });
  }

  const agents = LEGACY_AGENTS.map((entry) => {
    const desc = runtime.resolver.describeBinding(entry.capability);
    return {
      id: entry.id,
      name: entry.name,
      description: entry.description,
      model: desc.model ?? entry.defaultModel,
      defaultModel: entry.defaultModel,
      host: desc.bound && desc.hostId ? `host_${desc.hostId}` : "",
      hostLabel: desc.hostLabel ?? "(unbound)",
      status: desc.status === "online" ? "online" : "offline",
      envVar: entry.envVar,
      changed: Boolean(desc.model && desc.model !== entry.defaultModel),
    };
  });

  return c.json({ agents });
});

// GET /api/agents/ollama-models — list available models from an Ollama host
//
// `host` is the synthetic `host_<id>` string emitted by GET /agents above.
// We look the host up in the host store and hit its Ollama service's
// `/api/tags` endpoint directly. Phase D will replace this with the
// per-host resource listing endpoint.
agentRoutes.get("/agents/ollama-models", async (c) => {
  const hostParam = c.req.query("host");
  if (!hostParam) return c.json({ models: [] });

  let runtime;
  try {
    runtime = getCapabilitiesRuntime();
  } catch {
    return c.json({ models: [] });
  }

  // Accept either the new `host_<id>` form or a raw URL (back-compat: a
  // freshly mounted UI may briefly hold an old URL before re-fetching).
  let hostUrl: string | undefined;
  if (hostParam.startsWith("host_")) {
    const id = hostParam.slice("host_".length);
    const host = runtime.hosts.get(id);
    if (host) {
      const ollama = host.services.find((s) => s.providerId === "ollama" && s.enabled);
      if (ollama) hostUrl = `http://${host.hostname}:${ollama.port}`;
    }
  } else if (/^https?:\/\//.test(hostParam)) {
    hostUrl = hostParam;
  }

  if (!hostUrl) return c.json({ models: [] });

  try {
    const res = await fetch(`${hostUrl}/api/tags`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return c.json({ models: [] });
    const data = (await res.json()) as {
      models?: Array<{ name: string; size?: number }>;
    };
    const models = (data.models ?? [])
      .map((m) => ({ name: m.name, size: m.size ?? 0 }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return c.json({ models });
  } catch {
    return c.json({ models: [] });
  }
});

// PUT /api/agents/:id — update the model on an agent's underlying binding.
//
// Phase D ships the canonical write surface at
// `POST /api/capabilities/:id/binding`. Until then this is a best-effort
// shim: if the capability already has a binding (env-bootstrap or operator
// setup created one), we update only its `model` field. If no binding
// exists, the operator must set one up via Phase D's endpoint first.
agentRoutes.put("/agents/:id", async (c) => {
  const id = c.req.param("id");
  const entry = LEGACY_AGENTS.find((a) => a.id === id);
  if (!entry) return c.json({ error: "Unknown agent" }, 404);

  let runtime;
  try {
    runtime = getCapabilitiesRuntime();
  } catch {
    return c.json(
      { error: "Capabilities subsystem not initialized" },
      503,
    );
  }

  const body = (await c.req.json().catch(() => ({}))) as { model?: string };
  const nextModel = body.model ?? entry.defaultModel;

  const existing = runtime.bindings.get(entry.capability);
  if (!existing) {
    return c.json(
      {
        error:
          "Capability has no binding. Use POST /api/capabilities/:id/binding (Phase D).",
      },
      501,
    );
  }

  runtime.bindings.set(entry.capability, {
    ...existing,
    model: nextModel,
  });
  return c.json({ ok: true });
});

// DELETE /api/agents/:id — clear the model override.
//
// Best-effort: drops just the `model` field on the existing binding so
// the provider falls back to its default resource. Phase D's
// `DELETE /api/capabilities/:id/binding` clears the binding entirely.
agentRoutes.delete("/agents/:id", async (c) => {
  const id = c.req.param("id");
  const entry = LEGACY_AGENTS.find((a) => a.id === id);
  if (!entry) return c.json({ error: "Unknown agent" }, 404);

  let runtime;
  try {
    runtime = getCapabilitiesRuntime();
  } catch {
    return c.json(
      { error: "Capabilities subsystem not initialized" },
      503,
    );
  }

  const existing = runtime.bindings.get(entry.capability);
  if (!existing) return c.json({ ok: true });

  const { model: _drop, ...rest } = existing;
  runtime.bindings.set(entry.capability, rest);
  return c.json({ ok: true });
});
