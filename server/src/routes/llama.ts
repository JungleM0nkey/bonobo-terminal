import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { llamaManager } from "../services/llamaManager.js";
import { LLM_BASE_URL } from "../services/llmService.js";
import { getDevAuthToken } from "../services/auth.js";
import { getErrorMessage } from "../utils/errorMessage.js";
import {
  loadOverrides,
  getOverridesFor,
  setOverridesFor,
  mergeOverridesFor,
  clearOverridesFor,
  validateOverrides,
  setActivePresetId,
  resolvePreset,
  saveRollbackSnapshot,
  getRollbackSnapshot,
  restoreRollbackSnapshot,
  clearRollbackSnapshot,
  type OverridableFields,
} from "../config/presetOverrides.js";
import { findPreset, ALL_PRESETS } from "../config/modelPresets.js";
import { runAutoTune, AutoTuneError } from "../services/autoTuneService.js";
import { insertAutoTuneSession, getAutoTuneSessions } from "../services/autoTuneDb.js";
import {
  insertSpeedTest,
  getSpeedTests,
  getLatestSpeeds,
  deleteSpeedTest,
  type ConfigSnapshot,
} from "../services/speedTestDb.js";

const llamaRoutes = new Hono();

// GET /api/llama/status — current status snapshot
llamaRoutes.get("/llama/status", (c) => {
  return c.json({
    status: llamaManager.status,
    pid: llamaManager.pid,
    error: llamaManager.error,
    config: llamaManager.getConfig(),
    crashHistory: llamaManager.crashHistory,
  });
});

// GET /api/llama/status/stream — SSE stream of status changes
llamaRoutes.get("/llama/status/stream", (c) => {
  return streamSSE(c, async (stream) => {
    // Send initial status immediately
    await stream.writeSSE({
      data: JSON.stringify({
        status: llamaManager.status,
        pid: llamaManager.pid,
        error: llamaManager.error,
        activePresetId: llamaManager.getConfig().activePresetId,
      }),
    });

    const listener = (payload: Record<string, unknown>) => {
      stream.writeSSE({ data: JSON.stringify(payload) }).catch(() => { /* expected: client may disconnect */ });
    };
    llamaManager.on("status", listener);

    // Keep-alive heartbeat every 15s (prevents proxy timeouts)
    const heartbeat = setInterval(() => {
      stream.writeSSE({ event: "heartbeat", data: "" })
        .catch(() => { clearInterval(heartbeat); /* expected: client may disconnect */ });
    }, 15000);

    // Wait until client disconnects
    await new Promise<void>((resolve) => {
      stream.onAbort(resolve);
    });

    llamaManager.off("status", listener);
    clearInterval(heartbeat);
  });
});

// GET /api/llama/config — config + dev auth token
llamaRoutes.get("/llama/config", (c) => {
  const authToken = getDevAuthToken();
  return c.json({
    ...llamaManager.getConfig(),
    ...(authToken ? { authToken } : {}),
  });
});

// GET /api/llama/presets — list available model presets
llamaRoutes.get("/llama/presets", async (c) => {
  const presets = llamaManager.getPresets();
  const enriched = await Promise.all(
    presets.map(async (p) => {
      if (p.remote || !p.modelPath) return p;
      try {
        const stat = Bun.file(p.modelPath);
        const size = await stat.size;
        return { ...p, modelFileSize: size };
      } catch {
        return p;
      }
    }),
  );
  return c.json(enriched);
});

// POST /api/llama/start
llamaRoutes.post("/llama/start", async (c) => {
  try {
    await llamaManager.start();
    return c.json({ status: llamaManager.status, pid: llamaManager.pid });
  } catch (err) {
    return c.json(
      { error: getErrorMessage(err) },
      409
    );
  }
});

// POST /api/llama/stop
llamaRoutes.post("/llama/stop", async (c) => {
  try {
    await llamaManager.stop();
    return c.json({ status: llamaManager.status });
  } catch (err) {
    return c.json(
      { error: getErrorMessage(err) },
      500
    );
  }
});

// POST /api/llama/restart
llamaRoutes.post("/llama/restart", async (c) => {
  try {
    await llamaManager.restart();
    return c.json({ status: llamaManager.status, pid: llamaManager.pid });
  } catch (err) {
    return c.json(
      { error: getErrorMessage(err) },
      500
    );
  }
});

// POST /api/llama/select — set the active preset without starting the model
llamaRoutes.post("/llama/select", async (c) => {
  const { presetId } = await c.req.json<{ presetId: string }>();
  const preset = findPreset(presetId);
  if (!preset) return c.json({ error: `Unknown preset: ${presetId}` }, 400);
  setActivePresetId(presetId);
  return c.json({ presetId, label: preset.label, remote: !!preset.remote });
});

// POST /api/llama/swap — swap to a different model preset
llamaRoutes.post("/llama/swap", async (c) => {
  const { presetId } = await c.req.json<{ presetId: string }>();
  try {
    await llamaManager.swap(presetId);
    return c.json({ status: llamaManager.status, pid: llamaManager.pid });
  } catch (err) {
    return c.json(
      { error: getErrorMessage(err) },
      400
    );
  }
});

// ─── Preset Override Endpoints ───────────────────────────────────────────────

// GET /api/llama/overrides — all overrides (or ?presetId=x for one preset + base values)
llamaRoutes.get("/llama/overrides", (c) => {
  const presetId = c.req.query("presetId");
  if (presetId) {
    const base = findPreset(presetId);
    return c.json({
      presetId,
      overrides: getOverridesFor(presetId),
      base: base ? {
        contextSize: base.contextSize,
        cacheTypeK: base.cacheTypeK,
        cacheTypeV: base.cacheTypeV,
        cacheRam: base.cacheRam,
        gpuLayers: base.gpuLayers,
        batchSize: base.batchSize,
        ubatchSize: base.ubatchSize,
        threads: base.threads,
        thinkingBudget: base.thinkingBudget,
        flashAttention: base.flashAttention,
        nativeToolCalling: base.nativeToolCalling,
        cpuMoe: base.cpuMoe,
        autoFit: base.autoFit,
        fitMargin: base.fitMargin,
        specType: base.specType,
        temperature: base.temperature,
        repeatPenalty: base.repeatPenalty,
        topP: base.topP,
        minP: base.minP,
        mmproj: !!base.mmproj,
        useModelTemplate: base.useModelTemplate,
      } : null,
    });
  }
  return c.json(loadOverrides());
});

// PUT /api/llama/overrides/:presetId — set overrides for a preset (or "_global")
llamaRoutes.put("/llama/overrides/:presetId", async (c) => {
  const presetId = c.req.param("presetId");
  const overrides = await c.req.json<Partial<OverridableFields>>();
  const base = findPreset(presetId);

  const error = validateOverrides(overrides, base);
  if (error) {
    return c.json({ error }, 400);
  }

  setOverridesFor(presetId, overrides);
  return c.json({ presetId, overrides: getOverridesFor(presetId) });
});

// PATCH /api/llama/overrides/:presetId — merge into existing overrides (used by auto-tune apply)
llamaRoutes.patch("/llama/overrides/:presetId", async (c) => {
  const presetId = c.req.param("presetId");
  const patch = await c.req.json<Partial<OverridableFields>>();
  const base = findPreset(presetId);

  // Validate the merged result against the base preset
  const existing = getOverridesFor(presetId);
  const merged = { ...existing, ...patch };
  const error = validateOverrides(merged, base);
  if (error) {
    return c.json({ error }, 400);
  }

  // Save rollback snapshot before applying auto-tune changes
  saveRollbackSnapshot(presetId);
  mergeOverridesFor(presetId, patch);
  return c.json({ presetId, overrides: getOverridesFor(presetId) });
});

// GET /api/llama/overrides/:presetId/rollback — check if rollback snapshot exists
llamaRoutes.get("/llama/overrides/:presetId/rollback", (c) => {
  const presetId = c.req.param("presetId");
  const snapshot = getRollbackSnapshot(presetId);
  return c.json({ presetId, hasRollback: snapshot !== null, snapshot });
});

// POST /api/llama/overrides/:presetId/rollback — restore pre-tune config
llamaRoutes.post("/llama/overrides/:presetId/rollback", (c) => {
  const presetId = c.req.param("presetId");
  const restored = restoreRollbackSnapshot(presetId);
  if (!restored) return c.json({ error: "No rollback snapshot found" }, 404);
  return c.json({ presetId, restored: true, overrides: getOverridesFor(presetId) });
});

// DELETE /api/llama/overrides/:presetId/rollback — clear rollback snapshot (config is confirmed good)
llamaRoutes.delete("/llama/overrides/:presetId/rollback", (c) => {
  const presetId = c.req.param("presetId");
  clearRollbackSnapshot(presetId);
  return c.json({ presetId, cleared: true });
});

// DELETE /api/llama/overrides/:presetId — clear overrides for a preset
llamaRoutes.delete("/llama/overrides/:presetId", (c) => {
  const presetId = c.req.param("presetId");
  clearOverridesFor(presetId);
  return c.json({ presetId, cleared: true });
});

// ---------------------------------------------------------------------------
// POST /api/llama/speed-test — lightweight inference speed measurement
// ---------------------------------------------------------------------------
let speedTestRunning = false;

llamaRoutes.post("/llama/speed-test", async (c) => {
  if (llamaManager.status !== "running") {
    return c.json({ error: "Model is not running" }, 409);
  }
  if (speedTestRunning) {
    return c.json({ error: "Speed test already in progress" }, 409);
  }

  const body = await c.req.json<{ presetId?: string }>().catch(() => ({} as { presetId?: string }));
  const presetId = body.presetId ?? llamaManager.getConfig()?.activePresetId ?? "unknown";
  const preset = findPreset(presetId);
  const resolved = resolvePreset(presetId);

  speedTestRunning = true;
  try {
    // Run 3 iterations: first is warm-up (cold caches, JIT), keep best 2, report median.
    const runs: Awaited<ReturnType<typeof runSpeedTest>>[] = [];
    for (let i = 0; i < 3; i++) {
      runs.push(await runSpeedTest());
    }
    // Discard warm-up (run 0), take median of runs 1+2 by t/s
    const measured = runs.slice(1).sort((a, b) => a.tokensPerSecond - b.tokensPerSecond);
    const median = measured[Math.floor(measured.length / 2)];

    // Build config snapshot from resolved preset (base + overrides)
    const snapshot: ConfigSnapshot = {};
    if (resolved) {
      const src = resolved as unknown as Record<string, unknown>;
      for (const key of [
        "gpuLayers", "autoFit", "fitMargin", "cpuMoe",
        "contextSize", "batchSize", "ubatchSize", "cacheTypeK", "cacheTypeV", "cacheRam",
        "threads", "parallelSlots", "flashAttention",
        "specType", "specNgramSizeN", "draftMin", "draftMax",
        "nativeToolCalling", "thinkingBudget",
      ] as const) {
        const val = src[key];
        if (val !== undefined) (snapshot as Record<string, unknown>)[key] = val;
      }
    }

    const record = insertSpeedTest({
      presetId,
      presetLabel: preset?.label ?? presetId,
      tokensPerSecond: median.tokensPerSecond,
      ttftMs: median.ttftMs,
      completionTokens: median.completionTokens,
      promptTokens: median.promptTokens,
      totalMs: median.totalMs,
      configSnapshot: snapshot,
    });

    return c.json(record);
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 500);
  } finally {
    speedTestRunning = false;
  }
});

// GET /api/llama/speed-tests/latest — latest t/s per preset (for card display)
llamaRoutes.get("/llama/speed-tests/latest", (c) => {
  return c.json(getLatestSpeeds());
});

// GET /api/llama/speed-tests/:presetId — full history for a preset
llamaRoutes.get("/llama/speed-tests/:presetId", (c) => {
  const presetId = c.req.param("presetId");
  return c.json(getSpeedTests(presetId));
});

// DELETE /api/llama/speed-tests/:id — delete a single record
llamaRoutes.delete("/llama/speed-tests/:id", (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isFinite(id)) return c.json({ error: "Invalid ID" }, 400);
  const deleted = deleteSpeedTest(id);
  return c.json({ deleted });
});

// POST /api/llama/auto-tune — LLM-powered parameter optimization
let autoTuneRunning = false;

llamaRoutes.post("/llama/auto-tune", async (c) => {
  if (autoTuneRunning) {
    return c.json({ error: "Auto-tune already in progress" }, 409);
  }

  const body = await c.req.json<{ presetId?: string; remotePresetId?: string }>().catch(() => ({} as { presetId?: string; remotePresetId?: string }));
  const presetId = body.presetId ?? llamaManager.getConfig()?.activePresetId;
  if (!presetId) return c.json({ error: "No preset specified" }, 400);

  const localPreset = findPreset(presetId);
  if (!localPreset) return c.json({ error: `Unknown preset: ${presetId}` }, 400);

  // Find a remote preset to use as the tuning LLM
  const remotePresetId = body.remotePresetId;
  const remotePreset = remotePresetId
    ? findPreset(remotePresetId)
    : ALL_PRESETS.find((p) => p.remote && p.apiKeyEnv);
  if (!remotePreset?.remote) return c.json({ error: "No remote preset available for auto-tune" }, 400);

  const apiKey = process.env[remotePreset.apiKeyEnv ?? ""];
  if (!apiKey) return c.json({ error: `Missing API key: ${remotePreset.apiKeyEnv}` }, 400);

  const resolved = resolvePreset(presetId);
  if (!resolved) return c.json({ error: "Could not resolve preset" }, 400);

  autoTuneRunning = true;
  try {
    const result = await runAutoTune({
      presetId,
      resolvedPreset: resolved,
      localPreset,
      remotePreset,
      apiKey,
    });

    // Persist the session for audit trail
    const session = insertAutoTuneSession({
      presetId,
      presetLabel: localPreset.label,
      remoteModel: result.remoteModel,
      suggestions: result.suggestions,
      reasoning: result.reasoning,
      summary: result.summary,
      currentConfig: result.currentConfig,
    });

    return c.json({ ...result, sessionId: session.id });
  } catch (err) {
    if (err instanceof AutoTuneError) {
      return c.json({ error: err.message, raw: err.raw }, err.statusCode as 400 | 500 | 502);
    }
    return c.json({ error: getErrorMessage(err) }, 500);
  } finally {
    autoTuneRunning = false;
  }
});

// GET /api/llama/auto-tune/:presetId — get auto-tune session history for a preset
llamaRoutes.get("/llama/auto-tune/:presetId", (c) => {
  const presetId = c.req.param("presetId");
  return c.json(getAutoTuneSessions(presetId));
});

/** Send a short prompt to the running llama-server and measure generation speed.
 *  Thinking is disabled to get a clean measurement of pure token generation throughput. */
async function runSpeedTest(): Promise<{
  tokensPerSecond: number;
  ttftMs: number;
  completionTokens: number;
  promptTokens: number;
  totalMs: number;
}> {
  const body = {
    messages: [
      { role: "user", content: "Count from 1 to 50, one number per line." },
    ],
    model: "default",
    stream: true,
    stream_options: { include_usage: true },
    temperature: 0.1,
    max_tokens: 256,
    // Disable thinking so all tokens are pure content generation.
    // With thinking enabled, the model spends tokens on reasoning which
    // conflates thinking speed with generation speed.
    // Uses llama.cpp's chat_template_kwargs to inject empty think tags.
    chat_template_kwargs: { enable_thinking: false },
  };

  const startTime = performance.now();
  let firstTokenTime = 0;

  const response = await fetch(`${LLM_BASE_URL}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`LLM error ${response.status}: ${text.slice(0, 200)}`);
  }
  if (!response.body) throw new Error("No response body");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let partial = "";
  let promptTokens = 0;
  let completionTokens = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      const text = partial + decoder.decode(value, { stream: true });
      const lines = text.split("\n");
      partial = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data: ") || trimmed === "data: [DONE]") continue;

        try {
          const chunk = JSON.parse(trimmed.slice(6));
          // Record TTFT on first output token (content or thinking)
          if (!firstTokenTime) {
            const delta = chunk.choices?.[0]?.delta;
            if (delta?.content || delta?.reasoning_content) {
              firstTokenTime = performance.now();
            }
          }
          if (chunk.usage) {
            promptTokens = chunk.usage.prompt_tokens ?? 0;
            completionTokens = chunk.usage.completion_tokens ?? 0;
          }
        } catch {
          // skip malformed lines
        }
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }

  const totalMs = performance.now() - startTime;
  const ttftMs = firstTokenTime ? firstTokenTime - startTime : 0;
  // Measure generation speed excluding prompt evaluation (TTFT).
  // Using totalMs includes prefill time which unfairly penalizes models
  // with slow prompt eval (e.g., CPU-offloaded layers, large batch).
  const generationMs = ttftMs > 0 ? totalMs - ttftMs : totalMs;
  const tokensPerSecond = completionTokens > 0 && generationMs > 0
    ? completionTokens / (generationMs / 1000)
    : 0;

  return {
    tokensPerSecond: Math.round(tokensPerSecond),
    ttftMs: Math.round(ttftMs),
    completionTokens,
    promptTokens,
    totalMs: Math.round(totalMs),
  };
}

export { llamaRoutes };
