/**
 * Speed test runner — sends short prompts to the local llama-server and measures
 * inference speed (tokens/second, TTFT, prefill throughput).
 *
 * Protocol: 3 iterations (1 warmup + 2 measured), reports median of measured runs.
 * Yields phase events so the caller (route handler) can stream progress via SSE.
 */

import { LLM_BASE_URL } from "./llmService.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("speed-test-runner");

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SingleRunResult {
  tokensPerSecond: number;
  generationTps: number;
  prefillTps: number;
  ttftMs: number;
  completionTokens: number;
  promptTokens: number;
  totalMs: number;
}

export interface SpeedTestResult extends SingleRunResult {
  runCount: number;
  allRuns: SingleRunResult[];
}

/** Events yielded by `runSpeedTest` for SSE streaming. */
export type SpeedTestPhaseEvent =
  | { phase: "warmup" }
  | { phase: "run"; index: number; of: number }
  | { phase: "done"; result: SpeedTestResult }
  | { phase: "error"; error: string };

// ---------------------------------------------------------------------------
// Concurrency guard + safety timer
// ---------------------------------------------------------------------------

const SPEED_TEST_MAX_MS = 60_000; // safety reset if stream abandoned

let speedTestRunning = false;
let speedTestSafetyTimer: ReturnType<typeof setTimeout> | undefined;

/** Returns true if a speed test is currently in progress. */
export function isSpeedTestRunning(): boolean {
  return speedTestRunning;
}

// ---------------------------------------------------------------------------
// Prompt
// ---------------------------------------------------------------------------

/**
 * Realistic prompt that exercises mixed content (not just counting).
 * Prefixed with /no_think to disable extended reasoning on Qwen3/DeepSeek models —
 * thinking tokens inflate TTFT and skew speed measurements.
 */
const SPEED_TEST_PROMPT =
  "/no_think\nWrite a short paragraph explaining how a CPU cache hierarchy works, then list 5 key differences between L1, L2, and L3 caches.";

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** Execute a single speed test run against the running llama-server. */
async function singleSpeedRun(): Promise<SingleRunResult> {
  const body = {
    messages: [{ role: "user", content: SPEED_TEST_PROMPT }],
    model: "default",
    stream: true,
    stream_options: { include_usage: true },
    temperature: 0.1,
    max_tokens: 256,
    // Disable thinking on models that support it (backup for /no_think in prompt)
    chat_template_kwargs: { enable_thinking: false },
  };

  const startTime = performance.now();
  let firstTokenTime = 0;

  const response = await fetch(`${LLM_BASE_URL}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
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
  let contentChunks = 0; // count content delta chunks as fallback token estimate
  let reasoningChunks = 0; // track reasoning_content if model ignores /no_think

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
        const delta = chunk.choices?.[0]?.delta;
        if (delta?.content) {
          if (!firstTokenTime) firstTokenTime = performance.now();
          contentChunks++;
        }
        // Track reasoning tokens as fallback (model ignored /no_think)
        if (delta?.reasoning_content) {
          if (!firstTokenTime) firstTokenTime = performance.now();
          reasoningChunks++;
        }
        if (chunk.usage) {
          promptTokens = chunk.usage.prompt_tokens ?? 0;
          completionTokens = chunk.usage.completion_tokens ?? 0;
        }
      } catch { /* skip malformed */ }
    }
  }

  // If server-reported completion_tokens is 0, use observed chunk count as fallback.
  // Prefer content chunks; fall back to reasoning chunks if model only produced thinking.
  if (completionTokens === 0) {
    completionTokens = contentChunks > 0 ? contentChunks : reasoningChunks;
  }

  const endTime = performance.now();
  const totalMs = endTime - startTime;
  const ttftMs = firstTokenTime ? firstTokenTime - startTime : 0;
  const generationMs = firstTokenTime ? endTime - firstTokenTime : totalMs;

  const tokensPerSecond = completionTokens > 0 && totalMs > 0
    ? completionTokens / (totalMs / 1000) : 0;
  const generationTps = completionTokens > 0 && generationMs > 0
    ? completionTokens / (generationMs / 1000) : 0;
  const prefillTps = promptTokens > 0 && ttftMs > 0
    ? promptTokens / (ttftMs / 1000) : 0;

  return {
    tokensPerSecond: Math.round(tokensPerSecond * 10) / 10,
    generationTps: Math.round(generationTps * 10) / 10,
    prefillTps: Math.round(prefillTps),
    ttftMs: Math.round(ttftMs),
    completionTokens,
    promptTokens,
    totalMs: Math.round(totalMs),
  };
}

/** Pick the median result by generationTps from measured runs. */
function pickMedian(runs: SingleRunResult[]): SingleRunResult {
  const sorted = [...runs].sort((a, b) => a.generationTps - b.generationTps);
  return sorted[Math.floor(sorted.length / 2)];
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Run a full speed test: 1 warmup + 2 measured runs, yielding phase events.
 *
 * The caller is responsible for consuming the generator (e.g. streaming via SSE).
 * The concurrency guard and safety timer are managed internally — the generator's
 * finally block always resets the flag, even if the consumer aborts early.
 *
 * @throws Never — errors are yielded as `{ phase: "error" }` events.
 */
export async function* runSpeedTest(): AsyncGenerator<SpeedTestPhaseEvent> {
  if (speedTestRunning) {
    yield { phase: "error", error: "Speed test already in progress" };
    return;
  }

  speedTestRunning = true;
  // Safety timer: reset flag if the generator is abandoned without finally running
  speedTestSafetyTimer = setTimeout(() => {
    log.warn("Speed test safety timer fired — resetting running flag");
    speedTestRunning = false;
  }, SPEED_TEST_MAX_MS);

  try {
    // Phase 1: warmup
    yield { phase: "warmup" };
    await singleSpeedRun();

    // Phase 2-3: measured runs
    const measured: SingleRunResult[] = [];
    for (let i = 0; i < 2; i++) {
      yield { phase: "run", index: i + 1, of: 2 };
      measured.push(await singleSpeedRun());
    }

    const median = pickMedian(measured);
    const result: SpeedTestResult = { ...median, runCount: 3, allRuns: measured };

    yield { phase: "done", result };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    yield { phase: "error", error: message };
  } finally {
    clearTimeout(speedTestSafetyTimer);
    speedTestRunning = false;
  }
}
