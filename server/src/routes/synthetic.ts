import { Hono } from "hono";
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { ALL_PRESETS, resolveApiKey } from "../config/modelPresets.js";
import { SERVER_DATA_DIR } from "../config/paths.js";
import { getErrorMessage } from "../utils/errorMessage.js";
import { createLogger } from "../utils/logger.js";
import { getProxyForUrl } from "../config/proxyConfig.js";

const log = createLogger("providers");
const syntheticRoutes = new Hono();

// ---------------------------------------------------------------------------
// Provider helpers
// ---------------------------------------------------------------------------

/** Known remote providers with their API key env var and health-check URL. */
const PROVIDERS: Record<string, { apiKeyEnv: string; healthUrl: (baseUrl: string) => string }> = {
  Synthetic: {
    apiKeyEnv: "SYNTHETIC_API_KEY",
    healthUrl: (base) => `${base}/models`,
  },
  DeepInfra: {
    apiKeyEnv: "DEEPINFRA_API_KEY",
    healthUrl: (base) => `${base}/models`,
  },
};

// ---------------------------------------------------------------------------
// API key persistence — survives server restarts
// ---------------------------------------------------------------------------

const KEYS_PATH = join(SERVER_DATA_DIR, "api-keys.json");

/** Load saved API keys from disk and inject into process.env. */
function loadSavedApiKeys(): void {
  try {
    if (!existsSync(KEYS_PATH)) return;
    const raw = readFileSync(KEYS_PATH, "utf-8");
    const saved = JSON.parse(raw) as Record<string, string>;
    for (const [envVar, key] of Object.entries(saved)) {
      // Only set if env var is unset or empty (non-empty .env values take precedence)
      if (!process.env[envVar]?.trim()) {
        process.env[envVar] = key;
        log.info(`Loaded saved API key for ${envVar}`);
      }
    }
  } catch (err) {
    log.warn(`Failed to load saved API keys: ${err}`);
  }
}

/** Persist an API key to disk. */
function saveApiKey(envVar: string, key: string): void {
  try {
    if (!existsSync(SERVER_DATA_DIR)) {
      mkdirSync(SERVER_DATA_DIR, { recursive: true });
    }
    let saved: Record<string, string> = {};
    if (existsSync(KEYS_PATH)) {
      try {
        saved = JSON.parse(readFileSync(KEYS_PATH, "utf-8"));
      } catch { /* start fresh */ }
    }
    saved[envVar] = key;
    const tmpPath = KEYS_PATH + ".tmp";
    writeFileSync(tmpPath, JSON.stringify(saved, null, 2), "utf-8");
    renameSync(tmpPath, KEYS_PATH);
  } catch (err) {
    log.warn(`Failed to save API key: ${err}`);
  }
}

// Load saved keys on module init (server startup)
loadSavedApiKeys();

// ---------------------------------------------------------------------------

/** Find first preset for a provider to derive baseUrl + key. */
function getProviderConfig(provider: string): { baseUrl: string; apiKey: string } | null {
  const meta = PROVIDERS[provider];
  if (!meta) return null;
  const preset = ALL_PRESETS.find((p) => p.remote && p.apiKeyEnv === meta.apiKeyEnv);
  if (!preset?.baseUrl) return null;
  const apiKey = resolveApiKey(preset);
  if (!apiKey) return null;
  return { baseUrl: preset.baseUrl, apiKey };
}

// ---------------------------------------------------------------------------
// GET /api/synthetic/status — Synthetic API connectivity + quota
// ---------------------------------------------------------------------------
syntheticRoutes.get("/synthetic/status", async (c) => {
  const cfg = getProviderConfig("Synthetic");
  if (!cfg) {
    return c.json({ connected: false, error: "SYNTHETIC_API_KEY not set", needsKey: true });
  }

  try {
    const modelsUrl = PROVIDERS.Synthetic.healthUrl(cfg.baseUrl);
    const modelsProxy = getProxyForUrl(modelsUrl, "llm");
    const modelsRes = await fetch(modelsUrl, {
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
      signal: AbortSignal.timeout(10_000),
      ...(modelsProxy ? { proxy: modelsProxy } : {}),
    } as RequestInit);

    if (!modelsRes.ok) {
      return c.json({
        connected: false,
        error: `API returned ${modelsRes.status}`,
      });
    }

    const modelsData = (await modelsRes.json()) as {
      data?: Array<{ id: string; name: string; context_length?: number }>;
    };

    // Fetch quota (also free)
    let quota: { limit?: number; requests?: number; renewsAt?: string } | null = null;
    try {
      const quotaProxy = getProxyForUrl("https://api.synthetic.new/v2/quotas", "llm");
      const quotaRes = await fetch("https://api.synthetic.new/v2/quotas", {
        headers: { Authorization: `Bearer ${cfg.apiKey}` },
        signal: AbortSignal.timeout(5_000),
        ...(quotaProxy ? { proxy: quotaProxy } : {}),
      } as RequestInit);
      if (quotaRes.ok) {
        const quotaData = (await quotaRes.json()) as {
          subscription?: { limit: number; requests: number; renewsAt: string };
        };
        quota = quotaData.subscription ?? null;
      }
    } catch {
      // Quota endpoint optional
    }

    return c.json({
      connected: true,
      modelCount: modelsData.data?.length ?? 0,
      quota,
    });
  } catch (err) {
    return c.json({
      connected: false,
      error: getErrorMessage(err),
    });
  }
});

// ---------------------------------------------------------------------------
// GET /api/synthetic/provider-status/:provider — check any remote provider
// ---------------------------------------------------------------------------
syntheticRoutes.get("/synthetic/provider-status/:provider", async (c) => {
  const provider = c.req.param("provider");
  const meta = PROVIDERS[provider];
  if (!meta) {
    return c.json({ connected: false, error: `Unknown provider: ${provider}` }, 400);
  }

  const cfg = getProviderConfig(provider);
  if (!cfg) {
    return c.json({ connected: false, error: `${meta.apiKeyEnv} not set`, needsKey: true });
  }

  try {
    const healthUrl = meta.healthUrl(cfg.baseUrl);
    const healthProxy = getProxyForUrl(healthUrl, "llm");
    const res = await fetch(healthUrl, {
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
      signal: AbortSignal.timeout(10_000),
      ...(healthProxy ? { proxy: healthProxy } : {}),
    } as RequestInit);

    if (!res.ok) {
      const status = res.status;
      return c.json({
        connected: false,
        error: status === 401 ? "Invalid API key" : `API returned ${status}`,
      });
    }

    return c.json({ connected: true });
  } catch (err) {
    return c.json({
      connected: false,
      error: getErrorMessage(err),
    });
  }
});

// ---------------------------------------------------------------------------
// PUT /api/synthetic/api-key — set a provider's API key (persisted to disk)
// ---------------------------------------------------------------------------
syntheticRoutes.put("/synthetic/api-key", async (c) => {
  const body = await c.req.json<{ provider: string; apiKey: string }>();
  const { provider, apiKey } = body;

  const meta = PROVIDERS[provider];
  if (!meta) {
    return c.json({ error: `Unknown provider: ${provider}` }, 400);
  }

  if (!apiKey || typeof apiKey !== "string") {
    return c.json({ error: "apiKey is required" }, 400);
  }

  const trimmed = apiKey.trim();

  // Set in process env so resolveApiKey() picks it up immediately
  process.env[meta.apiKeyEnv] = trimmed;

  // Persist to disk so it survives server restarts
  saveApiKey(meta.apiKeyEnv, trimmed);

  // Verify connectivity with the new key
  const cfg = getProviderConfig(provider);
  if (!cfg) {
    return c.json({ error: "Failed to resolve config after setting key" }, 500);
  }

  try {
    const verifyUrl = meta.healthUrl(cfg.baseUrl);
    const verifyProxy = getProxyForUrl(verifyUrl, "llm");
    const res = await fetch(verifyUrl, {
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
      signal: AbortSignal.timeout(10_000),
      ...(verifyProxy ? { proxy: verifyProxy } : {}),
    } as RequestInit);

    if (!res.ok) {
      const status = res.status;
      return c.json({
        set: true,
        connected: false,
        error: status === 401 ? "Invalid API key" : `API returned ${status}`,
      });
    }

    return c.json({ set: true, connected: true });
  } catch (err) {
    return c.json({
      set: true,
      connected: false,
      error: getErrorMessage(err),
    });
  }
});

// ---------------------------------------------------------------------------
// Provider usage / cost tracking — persisted to disk
// ---------------------------------------------------------------------------

const USAGE_PATH = join(SERVER_DATA_DIR, "provider-usage.json");

interface ProviderUsage {
  /** Total USD spent so far. */
  spent: number;
  /** Budget cap in USD (user-configurable). */
  budget: number;
  /** Cumulative input tokens. */
  inputTokens: number;
  /** Cumulative output tokens. */
  outputTokens: number;
}

function loadUsage(): Record<string, ProviderUsage> {
  try {
    if (existsSync(USAGE_PATH)) {
      return JSON.parse(readFileSync(USAGE_PATH, "utf-8"));
    }
  } catch { /* start fresh */ }
  return {};
}

function saveUsage(data: Record<string, ProviderUsage>): void {
  if (!existsSync(SERVER_DATA_DIR)) mkdirSync(SERVER_DATA_DIR, { recursive: true });
  const tmpPath = USAGE_PATH + ".tmp";
  writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf-8");
  renameSync(tmpPath, USAGE_PATH);
}

// GET /api/synthetic/usage/:provider — get usage/spending for a provider
syntheticRoutes.get("/synthetic/usage/:provider", (c) => {
  const provider = c.req.param("provider");
  const all = loadUsage();
  const usage = all[provider] ?? { spent: 0, budget: 30, inputTokens: 0, outputTokens: 0 };
  return c.json(usage);
});

// POST /api/synthetic/usage — record token usage from a completed request
syntheticRoutes.post("/synthetic/usage", async (c) => {
  const body = await c.req.json<{
    provider: string;
    inputTokens: number;
    outputTokens: number;
    inputPerMillion: number;
    outputPerMillion: number;
  }>();

  const { provider, inputTokens, outputTokens, inputPerMillion, outputPerMillion } = body;
  if (!provider || inputTokens == null || outputTokens == null) {
    return c.json({ error: "Missing required fields" }, 400);
  }

  const cost =
    (inputTokens / 1_000_000) * inputPerMillion +
    (outputTokens / 1_000_000) * outputPerMillion;

  const all = loadUsage();
  const prev = all[provider] ?? { spent: 0, budget: 30, inputTokens: 0, outputTokens: 0 };
  prev.spent = Math.round((prev.spent + cost) * 1_000_000) / 1_000_000; // avoid float drift
  prev.inputTokens += inputTokens;
  prev.outputTokens += outputTokens;
  all[provider] = prev;
  saveUsage(all);

  return c.json(prev);
});

// PUT /api/synthetic/usage/:provider/budget — update the budget cap
syntheticRoutes.put("/synthetic/usage/:provider/budget", async (c) => {
  const provider = c.req.param("provider");
  const body = await c.req.json<{ budget: number }>();
  if (body.budget == null || body.budget < 0) {
    return c.json({ error: "budget must be >= 0" }, 400);
  }

  const all = loadUsage();
  const prev = all[provider] ?? { spent: 0, budget: 30, inputTokens: 0, outputTokens: 0 };
  prev.budget = body.budget;
  all[provider] = prev;
  saveUsage(all);

  return c.json(prev);
});

export { syntheticRoutes };
