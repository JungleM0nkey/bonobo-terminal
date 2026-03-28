import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { llamaManager } from "../services/llamaManager.js";
import { getDevAuthToken } from "../services/auth.js";
import { getErrorMessage } from "../utils/errorMessage.js";
import {
  loadOverrides,
  getOverridesFor,
  setOverridesFor,
  clearOverridesFor,
  validateOverrides,
  type OverridableFields,
} from "../config/presetOverrides.js";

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
      }),
    });

    const listener = (payload: Record<string, unknown>) => {
      stream.writeSSE({ data: JSON.stringify(payload) }).catch(() => {});
    };
    llamaManager.on("status", listener);

    // Keep-alive heartbeat every 15s (prevents proxy timeouts)
    const heartbeat = setInterval(() => {
      stream.writeSSE({ event: "heartbeat", data: "" })
        .catch(() => clearInterval(heartbeat));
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

// GET /api/llama/overrides — all overrides (or ?presetId=x for one preset)
llamaRoutes.get("/llama/overrides", (c) => {
  const presetId = c.req.query("presetId");
  if (presetId) {
    return c.json({ presetId, overrides: getOverridesFor(presetId) });
  }
  return c.json(loadOverrides());
});

// PUT /api/llama/overrides/:presetId — set overrides for a preset (or "_global")
llamaRoutes.put("/llama/overrides/:presetId", async (c) => {
  const presetId = c.req.param("presetId");
  const overrides = await c.req.json<Partial<OverridableFields>>();

  const error = validateOverrides(overrides);
  if (error) {
    return c.json({ error }, 400);
  }

  setOverridesFor(presetId, overrides);
  return c.json({ presetId, overrides: getOverridesFor(presetId) });
});

// DELETE /api/llama/overrides/:presetId — clear overrides for a preset
llamaRoutes.delete("/llama/overrides/:presetId", (c) => {
  const presetId = c.req.param("presetId");
  clearOverridesFor(presetId);
  return c.json({ presetId, cleared: true });
});

export { llamaRoutes };
