import { Hono } from "hono";
import { ALL_PRESETS, resolveApiKey } from "../config/modelPresets.js";
import { getErrorMessage } from "../utils/errorMessage.js";

const syntheticRoutes = new Hono();

/** Find the first remote preset with Synthetic config to derive base URL + key. */
function getSyntheticConfig(): { baseUrl: string; apiKey: string } | null {
  const preset = ALL_PRESETS.find((p) => p.remote && p.apiKeyEnv === "SYNTHETIC_API_KEY");
  if (!preset?.baseUrl) return null;
  const apiKey = resolveApiKey(preset);
  if (!apiKey) return null;
  return { baseUrl: preset.baseUrl, apiKey };
}

// GET /api/synthetic/status — check Synthetic API connectivity and quota
syntheticRoutes.get("/synthetic/status", async (c) => {
  const cfg = getSyntheticConfig();
  if (!cfg) {
    return c.json({ connected: false, error: "SYNTHETIC_API_KEY not set" });
  }

  try {
    // Check connectivity by listing models (free, no rate limit impact)
    const modelsRes = await fetch(`${cfg.baseUrl}/models`, {
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
      signal: AbortSignal.timeout(10_000),
    });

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
      const quotaRes = await fetch("https://api.synthetic.new/v2/quotas", {
        headers: { Authorization: `Bearer ${cfg.apiKey}` },
        signal: AbortSignal.timeout(5_000),
      });
      if (quotaRes.ok) {
        const quotaData = (await quotaRes.json()) as {
          subscription?: { limit: number; requests: number; renewsAt: string };
        };
        quota = quotaData.subscription ?? null;
      }
    } catch {
      // Quota endpoint optional — don't fail the whole status check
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

export { syntheticRoutes };
