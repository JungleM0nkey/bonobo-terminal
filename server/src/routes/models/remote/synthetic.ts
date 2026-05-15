import { Hono } from "hono";
import { getErrorMessage } from "../../../utils/errorMessage.js";
import { getProxyForUrl } from "../../../config/proxyConfig.js";
import { PROVIDERS, getProviderConfig, saveApiKey } from "../../../services/apiKeyStore.js";
import { getUsage, recordUsage, setBudget } from "../../../services/providerUsageService.js";

const syntheticRoutes = new Hono();

/** Run a provider's connectivity probe. Returns whether the probe reached an
 *  authenticated endpoint plus the raw HTTP status for caller-specific copy. */
async function runProviderProbe(
  meta: (typeof PROVIDERS)[string],
  cfg: { baseUrl: string; apiKey: string },
  timeoutMs: number,
): Promise<{ ok: boolean; status: number }> {
  const p = meta.probe(cfg.baseUrl);
  const proxy = getProxyForUrl(p.url, "llm");
  // Providers that don't follow the OAuth Bearer convention declare their
  // own auth header pair (e.g. Anthropic's x-api-key + anthropic-version).
  const auth = p.authHeaders
    ? p.authHeaders(cfg.apiKey)
    : { Authorization: `Bearer ${cfg.apiKey}` };
  const res = await fetch(p.url, {
    method: p.method,
    headers: {
      ...auth,
      ...(p.body ? { "Content-Type": "application/json" } : {}),
    },
    body: p.body,
    signal: AbortSignal.timeout(timeoutMs),
    ...(proxy ? { proxy } : {}),
  } as RequestInit);
  const ok = res.ok || (p.okStatuses?.includes(res.status) ?? false);
  return { ok, status: res.status };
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
    const modelsUrl = `${cfg.baseUrl}/models`;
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
    const { ok, status } = await runProviderProbe(meta, cfg, 10_000);
    if (!ok) {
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
    const { ok, status } = await runProviderProbe(meta, cfg, 10_000);
    if (!ok) {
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
// Usage / cost tracking routes
// ---------------------------------------------------------------------------

// GET /api/synthetic/usage/:provider — get usage/spending for a provider
syntheticRoutes.get("/synthetic/usage/:provider", (c) => {
  const provider = c.req.param("provider");
  return c.json(getUsage(provider));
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
  if (!provider || typeof provider !== "string") {
    return c.json({ error: "provider is required" }, 400);
  }
  if (typeof inputTokens !== "number" || !isFinite(inputTokens) || inputTokens < 0) {
    return c.json({ error: "inputTokens must be a non-negative number" }, 400);
  }
  if (typeof outputTokens !== "number" || !isFinite(outputTokens) || outputTokens < 0) {
    return c.json({ error: "outputTokens must be a non-negative number" }, 400);
  }
  if (typeof inputPerMillion !== "number" || !isFinite(inputPerMillion) || inputPerMillion < 0) {
    return c.json({ error: "inputPerMillion must be a non-negative number" }, 400);
  }
  if (typeof outputPerMillion !== "number" || !isFinite(outputPerMillion) || outputPerMillion < 0) {
    return c.json({ error: "outputPerMillion must be a non-negative number" }, 400);
  }

  const updated = recordUsage(provider, inputTokens, outputTokens, inputPerMillion, outputPerMillion);
  return c.json(updated);
});

// PUT /api/synthetic/usage/:provider/budget — update the budget cap
syntheticRoutes.put("/synthetic/usage/:provider/budget", async (c) => {
  const provider = c.req.param("provider");
  const body = await c.req.json<{ budget: number }>();
  if (body.budget == null || body.budget < 0) {
    return c.json({ error: "budget must be >= 0" }, 400);
  }

  const updated = setBudget(provider, body.budget);
  return c.json(updated);
});

export { syntheticRoutes };
