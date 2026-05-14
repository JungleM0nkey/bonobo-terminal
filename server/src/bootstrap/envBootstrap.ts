import type { HostStore } from "../services/hosts/hostStore.js";
import type { BindingStore } from "../services/hosts/bindingStore.js";
import type { Host } from "../services/hosts/types.js";
import type { CapabilityId, BindingRecord } from "../services/capabilities/types.js";

export interface EnvBootstrapOptions {
  hosts: HostStore;
  bindings: BindingStore;
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>;
  now?: () => string;
}

interface EnvBinding {
  /** Env var holding the URL. */
  urlEnv: string;
  /** Env var holding the model id (optional; we have a default). */
  modelEnv: string;
  /** Default model id when modelEnv is unset. Mirrors current AGENT_DEFS. */
  defaultModel: string;
  /** Capability to bind. */
  capability: CapabilityId;
  /** Provider id. */
  providerId: string;
}

/** Mirrors the AGENT_DEFS table in the legacy agentConfigService.ts. */
const ENV_BINDINGS: EnvBinding[] = [
  { urlEnv: "VISION_OLLAMA_URL",          modelEnv: "VISION_MODEL",                   defaultModel: "gemma3:4b",          capability: "vision",          providerId: "ollama" },
  { urlEnv: "RESEARCH_AGENT_URL",         modelEnv: "RESEARCH_AGENT_MODEL",           defaultModel: "qwen3:1.7b",         capability: "research",        providerId: "ollama" },
  { urlEnv: "RESEARCH_AGENT_MELMBOX_URL", modelEnv: "RESEARCH_AGENT_MELMBOX_MODEL",   defaultModel: "qwen3:8b-q4_K_M",    capability: "research",        providerId: "ollama" },
  { urlEnv: "LOCAL_OLLAMA_URL",           modelEnv: "LOCAL_SUMMARIZER_MODEL",         defaultModel: "granite4:350m",      capability: "summarize.fast",  providerId: "ollama" },
  // Heuristic: SUMMARIZER_MODEL is typically a melmbox-style model; if present,
  // bind to its URL (which may be the same as VISION_OLLAMA_URL).
  { urlEnv: "VISION_OLLAMA_URL",          modelEnv: "SUMMARIZER_MODEL",               defaultModel: "qwen3:8b-q4_K_M",    capability: "summarize",       providerId: "ollama" },
];

function safeParseUrl(raw: string | undefined): URL | null {
  if (!raw) return null;
  try { return new URL(raw); } catch { return null; }
}

function isoNow(): string { return new Date().toISOString(); }

export function runEnvBootstrap(opts: EnvBootstrapOptions): void {
  if (opts.hosts.list().length > 0) return;

  const env = opts.env ?? process.env;
  const now = opts.now ?? isoNow;

  // First pass: build a hostname → host draft, accumulating services.
  const byHostname = new Map<string, Host>();
  const pendingBindings: Array<{ capability: CapabilityId; binding: BindingRecord }> = [];

  for (const def of ENV_BINDINGS) {
    const url = safeParseUrl(env[def.urlEnv]);
    if (!url) continue;
    const hostname = url.hostname;
    const port = Number(url.port) || 11434;
    let host = byHostname.get(hostname);
    if (!host) {
      host = {
        id: `host_${hostname.replace(/[^a-zA-Z0-9_-]/g, "_")}`,
        label: hostname,
        hostname,
        createdAt: now(),
        bootstrappedFromEnv: true,
        services: [],
      };
      byHostname.set(hostname, host);
    }
    if (!host.services.some((s) => s.providerId === def.providerId && s.port === port)) {
      host.services.push({ providerId: def.providerId, port, enabled: true, auth: null });
    }
    const model = env[def.modelEnv] ?? def.defaultModel;
    // If the same capability is bound twice across env vars, the LAST wins
    // (so RESEARCH_AGENT_MELMBOX_URL overrides RESEARCH_AGENT_URL for "research"
    // — matches the existing AGENT_DEFS ordering which lists melmbox as the
    // higher-priority research source on this box).
    pendingBindings.push({
      capability: def.capability,
      binding: { hostId: host.id, providerId: def.providerId, model },
    });
  }

  // Persist hosts.
  for (const h of byHostname.values()) opts.hosts.upsert(h);

  // Persist bindings (later wins — matches the LAST-WRITE-WINS comment above).
  for (const { capability, binding } of pendingBindings) {
    opts.bindings.set(capability, binding);
  }
}
