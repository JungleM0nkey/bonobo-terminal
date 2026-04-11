/**
 * Speed test service -- measures inference throughput of the running llama-server.
 *
 * Sends a short prompt, parses the SSE stream, calculates TTFT and generation
 * speed (t/s). Runs 3 iterations (first is warm-up), reports median of the
 * remaining two.
 */

import { LLM_BASE_URL } from "../llama/llmService.js";
import { llamaManager } from "../llama/llamaManager.js";
import { findPreset } from "../../config/modelPresets.js";
import { resolvePreset } from "../../config/presetOverrides.js";
import {
  insertSpeedTest,
  type ConfigSnapshot,
  type SpeedTestRecord,
} from "./speedTestDb.js";

// ---------------------------------------------------------------------------
// Concurrency guard
// ---------------------------------------------------------------------------

let speedTestRunning = false;

export function isSpeedTestRunning(): boolean {
  return speedTestRunning;
}

// ---------------------------------------------------------------------------
// Config snapshot builder
// ---------------------------------------------------------------------------

/** Project the resolved preset (base + overrides) into a config snapshot for storage. */
export function buildConfigSnapshot(presetId: string): ConfigSnapshot {
  const resolved = resolvePreset(presetId);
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
  return snapshot;
}

// ---------------------------------------------------------------------------
// Single speed test iteration
// ---------------------------------------------------------------------------

interface SpeedTestRun {
  tokensPerSecond: number;
  ttftMs: number;
  completionTokens: number;
  promptTokens: number;
  totalMs: number;
}

/** Send a short prompt to the running llama-server and measure generation speed.
 *  Thinking is disabled to get a clean measurement of pure token generation throughput. */
async function runSingleIteration(): Promise<SpeedTestRun> {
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

// ---------------------------------------------------------------------------
// Full speed test (3 iterations, median of last 2)
// ---------------------------------------------------------------------------

/**
 * Run a full speed test: 3 iterations where the first is warm-up,
 * then persist the median result and return it.
 *
 * Throws if the model is not running or a test is already in progress.
 */
export async function executeSpeedTest(presetId?: string): Promise<SpeedTestRecord> {
  if (llamaManager.status !== "running") {
    throw new SpeedTestError("Model is not running", 409);
  }
  if (speedTestRunning) {
    throw new SpeedTestError("Speed test already in progress", 409);
  }

  const resolvedPresetId = presetId ?? llamaManager.getConfig()?.activePresetId ?? "unknown";
  const preset = findPreset(resolvedPresetId);

  speedTestRunning = true;
  try {
    // Run 3 iterations: first is warm-up (cold caches, JIT), keep best 2, report median.
    const runs: SpeedTestRun[] = [];
    for (let i = 0; i < 3; i++) {
      runs.push(await runSingleIteration());
    }
    // Discard warm-up (run 0), take median of runs 1+2 by t/s
    const measured = runs.slice(1).sort((a, b) => a.tokensPerSecond - b.tokensPerSecond);
    const median = measured[Math.floor(measured.length / 2)];

    const snapshot = buildConfigSnapshot(resolvedPresetId);

    const record = insertSpeedTest({
      presetId: resolvedPresetId,
      presetLabel: preset?.label ?? resolvedPresetId,
      tokensPerSecond: median.tokensPerSecond,
      ttftMs: median.ttftMs,
      completionTokens: median.completionTokens,
      promptTokens: median.promptTokens,
      totalMs: median.totalMs,
      configSnapshot: snapshot,
    });

    return record;
  } finally {
    speedTestRunning = false;
  }
}

// ---------------------------------------------------------------------------
// Error type
// ---------------------------------------------------------------------------

export class SpeedTestError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
    this.name = "SpeedTestError";
  }
}
