import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { ikLlamaUpdater, detectVariant, GITHUB_REPO, type BinaryVariant } from "../services/ikLlamaUpdater.js";
import { getErrorMessage } from "../utils/errorMessage.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("updater");

const llamaUpdateRoutes = new Hono();

let cachedVariant: BinaryVariant | null = null;

// GET /llama/updates/info — static info (repo, variant, binary path)
llamaUpdateRoutes.get("/llama/updates/info", async (c) => {
  try {
    const { llamaManager } = await import("../services/llamaManager.js");
    if (!cachedVariant) {
      cachedVariant = await detectVariant();
    }
    const binaryPath = llamaManager.binaryPath;
    const managed = binaryPath.startsWith(ikLlamaUpdater.baseDir);
    return c.json({ repo: GITHUB_REPO, variant: cachedVariant, binaryPath, managed });
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 500);
  }
});

// GET /llama/updates/check — check for available updates
llamaUpdateRoutes.get("/llama/updates/check", async (c) => {
  try {
    const result = await ikLlamaUpdater.checkForUpdates();
    return c.json(result);
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 500);
  }
});

// GET /llama/updates/status — current version metadata
llamaUpdateRoutes.get("/llama/updates/status", (c) => {
  const meta = ikLlamaUpdater.getVersionMetadata();
  return c.json(meta ?? { current: null, previous: null, lastCheckAt: null });
});

// POST /llama/updates/install — start install (progress via GET .../progress SSE)
llamaUpdateRoutes.post("/llama/updates/install", async (c) => {
  let body: { tag?: string } = {};
  try {
    body = await c.req.json();
  } catch {
    // No body is fine — install latest
  }

  // Fire-and-forget install — progress via SSE on /progress endpoint
  ikLlamaUpdater.install(body.tag).catch((err) => {
    log.error(`install failed: ${getErrorMessage(err)}`);
  });

  return c.json({ status: "started" }, 202);
});

// GET /llama/updates/install/progress — SSE progress stream for active install
llamaUpdateRoutes.get("/llama/updates/install/progress", (c) => {
  return streamSSE(c, async (stream) => {
    const events = ["checking", "update-available", "downloading", "extracting", "installing", "complete", "error"];
    const listeners = new Map<string, (...args: unknown[]) => void>();

    for (const evt of events) {
      const fn = (...args: unknown[]) => {
        const data = args[0] ?? {};
        stream.writeSSE({ event: evt, data: JSON.stringify(data) }).catch(() => cleanup());
      };
      listeners.set(evt, fn);
      ikLlamaUpdater.on(evt, fn);
    }

    function cleanup() {
      for (const [evt, fn] of listeners) {
        ikLlamaUpdater.removeListener(evt, fn);
      }
    }

    // Wait until client disconnects or install completes.
    // Track the once listeners so we can remove them on abort (prevents leak).
    let onDone: (() => void) | null = null;
    await new Promise<void>((resolve) => {
      onDone = () => resolve();
      ikLlamaUpdater.once("complete", onDone);
      ikLlamaUpdater.once("error", onDone);
      stream.onAbort(() => {
        if (onDone) {
          ikLlamaUpdater.removeListener("complete", onDone);
          ikLlamaUpdater.removeListener("error", onDone);
        }
        resolve();
      });
    });

    cleanup();
  });
});

// GET /llama/updates/install/status — poll install progress (no SSE)
llamaUpdateRoutes.get("/llama/updates/install/status", (c) => {
  return c.json(ikLlamaUpdater.installProgress);
});

// POST /llama/updates/rollback — roll back to previous version
llamaUpdateRoutes.post("/llama/updates/rollback", async (c) => {
  try {
    await ikLlamaUpdater.rollback();
    const meta = ikLlamaUpdater.getVersionMetadata();
    return c.json({ success: true, current: meta?.current ?? null });
  } catch (err) {
    return c.json({ error: getErrorMessage(err) }, 400);
  }
});

export { llamaUpdateRoutes };
