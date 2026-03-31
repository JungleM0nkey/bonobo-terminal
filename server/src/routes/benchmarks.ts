import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { join, resolve } from "path";
import { readdirSync, readFileSync, unlinkSync, existsSync } from "fs";
import { runToolModeBenchmark } from "../benchmarks/benchmarkRunner.js";
import { getErrorMessage } from "../utils/errorMessage.js";
import { createLogger } from "../utils/logger.js";
import type { BenchmarkMode } from "../benchmarks/benchmarkTypes.js";

const log = createLogger("benchmarks");

const RESULTS_DIR = join(import.meta.dir, "../../benchmarks/results");

// Module-level concurrency guard
let isRunning = false;

const benchmarkRoutes = new Hono();

// POST /benchmarks/run — SSE streaming endpoint
benchmarkRoutes.post("/benchmarks/run", async (c) => {
  if (isRunning) {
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
    return c.json({ error: `Invalid mode: ${mode}` }, 400);
  }

  const runCount = body.runCount ?? 3;
  const skipMcp = body.skipMcp ?? false;
  const baseUrl = body.baseUrl ?? process.env.LLM_BASE_URL ?? "http://localhost:8080";

  if (baseUrl && baseUrl !== process.env.LLM_BASE_URL) {
    try {
      const parsed = new URL(baseUrl);
      const allowed = ["localhost", "127.0.0.1", "::1", "192.168.20.2", "192.168.30.50"];
      if (!allowed.includes(parsed.hostname)) {
        return c.json({ error: "baseUrl must be a local or known LAN address" }, 400);
      }
    } catch {
      return c.json({ error: "Invalid baseUrl" }, 400);
    }
  }

  isRunning = true;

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
          (event) => {
            stream.writeSSE({ data: JSON.stringify(event) });
          },
        );
      } catch (err) {
        const message = getErrorMessage(err);
        log.error(`Benchmark error: ${message}`);
        stream.writeSSE({
          data: JSON.stringify({ type: "error", message }),
        });
      } finally {
        isRunning = false;
      }
    });
  } catch (err) {
    isRunning = false;
    throw err;
  }
});

// GET /benchmarks/results — list result files with summary metadata
benchmarkRoutes.get("/benchmarks/results", (c) => {
  if (!existsSync(RESULTS_DIR)) {
    return c.json([]);
  }

  const files = readdirSync(RESULTS_DIR)
    .filter((f) => f.startsWith("toolmode_") && f.endsWith(".json"))
    .sort()
    .reverse();

  const results = files.map((filename) => {
    try {
      const raw = readFileSync(join(RESULTS_DIR, filename), "utf-8");
      const data = JSON.parse(raw) as {
        model?: { id?: string; params?: string };
        timestamp?: string;
        mode?: string;
        source?: string;
        partial?: boolean;
        completedTests?: number;
        summary?: Record<string, unknown>;
      };

      return {
        filename,
        model: data.model?.id ?? "unknown",
        params: data.model?.params ?? "unknown",
        timestamp: data.timestamp ?? null,
        mode: data.mode ?? "unknown",
        source: data.source ?? "unknown",
        partial: data.partial ?? false,
        completedTests: data.completedTests ?? 0,
        summary: data.summary ?? {},
      };
    } catch {
      return {
        filename,
        model: "unknown",
        params: "unknown",
        timestamp: null,
        mode: "unknown",
        source: "unknown",
        partial: false,
        completedTests: 0,
        summary: {},
      };
    }
  });

  return c.json(results);
});

// GET /benchmarks/results/:filename — return full result JSON
benchmarkRoutes.get("/benchmarks/results/:filename", (c) => {
  const filename = c.req.param("filename");

  // Validate filename: no path traversal, must end with .json
  if (filename.includes("..") || !filename.endsWith(".json")) {
    return c.json({ error: "Invalid filename" }, 400);
  }

  const filePath = join(RESULTS_DIR, filename);
  if (!resolve(filePath).startsWith(resolve(RESULTS_DIR) + "/")) {
    return c.json({ error: "Invalid filename" }, 400);
  }
  if (!existsSync(filePath)) {
    return c.json({ error: "File not found" }, 404);
  }

  try {
    const raw = readFileSync(filePath, "utf-8");
    const data = JSON.parse(raw);
    return c.json(data);
  } catch {
    return c.json({ error: "Failed to read result file" }, 500);
  }
});

// DELETE /benchmarks/results/:filename — remove a result file
benchmarkRoutes.delete("/benchmarks/results/:filename", (c) => {
  const filename = c.req.param("filename");

  if (filename.includes("..") || !filename.endsWith(".json")) {
    return c.json({ error: "Invalid filename" }, 400);
  }

  const filePath = join(RESULTS_DIR, filename);
  if (!resolve(filePath).startsWith(resolve(RESULTS_DIR) + "/")) {
    return c.json({ error: "Invalid filename" }, 400);
  }
  if (!existsSync(filePath)) {
    return c.json({ error: "File not found" }, 404);
  }

  try {
    unlinkSync(filePath);
    log.info(`Deleted benchmark result: ${filename}`);
    return c.json({ ok: true });
  } catch {
    return c.json({ error: "Failed to delete" }, 500);
  }
});

export { benchmarkRoutes };
