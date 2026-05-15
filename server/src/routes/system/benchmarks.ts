import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { runToolModeBenchmark } from "../../benchmarks/benchmarkRunner.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";
import {
  acquireBenchmarkLock,
  releaseBenchmarkLock,
  listBenchmarkResults,
  getBenchmarkResult,
  deleteBenchmarkResult,
} from "../../services/stores/benchmarkResultStore.js";
import type { BenchmarkMode } from "../../benchmarks/benchmarkTypes.js";
import { getCapabilitiesRuntime } from "../../bootstrap/initCapabilities.js";

function knownLanHostnames(): string[] {
  try {
    return getCapabilitiesRuntime().hosts.list().map((h) => h.hostname);
  } catch {
    return [];
  }
}

const log = createLogger("benchmarks");

const benchmarkRoutes = new Hono();

// POST /benchmarks/run — SSE streaming endpoint
benchmarkRoutes.post("/benchmarks/run", async (c) => {
  if (!acquireBenchmarkLock()) {
    return c.json({ error: "A benchmark is already running" }, 409);
  }

  let body: { mode?: string; runCount?: number; skipMcp?: boolean; baseUrl?: string };
  try {
    body = await c.req.json();
  } catch {
    body = {};
  }

  const mode = (body.mode ?? "compare") as BenchmarkMode;
  if (mode !== "native" && mode !== "xml" && mode !== "compare") {
    releaseBenchmarkLock();
    return c.json({ error: `Invalid mode: ${mode}` }, 400);
  }

  const runCount = body.runCount ?? 3;
  const skipMcp = body.skipMcp ?? false;
  const baseUrl = body.baseUrl ?? process.env.LLM_BASE_URL ?? "http://localhost:8080";

  if (baseUrl && baseUrl !== process.env.LLM_BASE_URL) {
    try {
      const parsed = new URL(baseUrl);
      const allowed = new Set([
        "localhost", "127.0.0.1", "::1",
        ...knownLanHostnames(),
      ]);
      if (!allowed.has(parsed.hostname)) {
        releaseBenchmarkLock();
        return c.json({ error: "baseUrl must be a local or known LAN address" }, 400);
      }
    } catch {
      releaseBenchmarkLock();
      return c.json({ error: "Invalid baseUrl" }, 400);
    }
  }

  try {
    return streamSSE(c, async (stream) => {
      const abortCtrl = new AbortController();
      stream.onAbort(() => abortCtrl.abort());

      try {
        await runToolModeBenchmark(
          {
            baseUrl,
            mode,
            runCount,
            skipMcp,
            signal: abortCtrl.signal,
            source: "api",
          },
          async (event) => {
            await stream.writeSSE({ data: JSON.stringify(event) });
          },
        );
      } catch (err) {
        const message = getErrorMessage(err);
        log.error(`Benchmark error: ${message}`);
        stream.writeSSE({
          data: JSON.stringify({ type: "error", message }),
        });
      } finally {
        releaseBenchmarkLock();
      }
    });
  } catch (err) {
    releaseBenchmarkLock();
    throw err;
  }
});

// GET /benchmarks/results — list result files with summary metadata
benchmarkRoutes.get("/benchmarks/results", (c) => {
  return c.json(listBenchmarkResults());
});

// GET /benchmarks/results/:filename — return full result JSON
benchmarkRoutes.get("/benchmarks/results/:filename", (c) => {
  const result = getBenchmarkResult(c.req.param("filename"));
  if ("error" in result) {
    return c.json({ error: result.error }, result.status as 400 | 404 | 500);
  }
  return c.json(result.data);
});

// DELETE /benchmarks/results/:filename — remove a result file
benchmarkRoutes.delete("/benchmarks/results/:filename", (c) => {
  const result = deleteBenchmarkResult(c.req.param("filename"));
  if ("error" in result) {
    return c.json({ error: result.error }, result.status as 400 | 404 | 500);
  }
  return c.json({ ok: true });
});

export { benchmarkRoutes };
