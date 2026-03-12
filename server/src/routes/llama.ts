import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { llamaManager } from "../services/llamaManager.js";

const llamaRoutes = new Hono();

// GET /api/llama/status — current status snapshot
llamaRoutes.get("/llama/status", (c) => {
  return c.json({
    status: llamaManager.status,
    pid: llamaManager.pid,
    error: llamaManager.error,
    config: llamaManager.getConfig(),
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
  const authToken = llamaManager.getDevAuthToken();
  return c.json({
    ...llamaManager.getConfig(),
    ...(authToken ? { authToken } : {}),
  });
});

// GET /api/llama/presets — list available model presets
llamaRoutes.get("/llama/presets", (c) => {
  return c.json(llamaManager.getPresets());
});

// POST /api/llama/start
llamaRoutes.post("/llama/start", async (c) => {
  try {
    await llamaManager.start();
    return c.json({ status: llamaManager.status, pid: llamaManager.pid });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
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
      { error: err instanceof Error ? err.message : String(err) },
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
      { error: err instanceof Error ? err.message : String(err) },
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
      { error: err instanceof Error ? err.message : String(err) },
      400
    );
  }
});

export { llamaRoutes };
