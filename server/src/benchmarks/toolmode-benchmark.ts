#!/usr/bin/env bun
/**
 * Tool Mode Benchmark CLI
 *
 * Compares native tool calling (OpenAI `tools` API) vs XML injection
 * (tools in system prompt) across accuracy, latency, and throughput.
 *
 * Usage:
 *   bun run src/benchmarks/toolmode-benchmark.ts
 *   bun run src/benchmarks/toolmode-benchmark.ts --mode=native --runs=5
 *   bun run src/benchmarks/toolmode-benchmark.ts --mode=xml --skip-mcp
 *   bun run src/benchmarks/toolmode-benchmark.ts --base-url=http://localhost:9090
 */

import { runToolModeBenchmark } from "./benchmarkRunner.js";
import type { BenchmarkEvent, BenchmarkMode } from "./benchmarkTypes.js";

// ---------------------------------------------------------------------------
// CLI argument parsing
// ---------------------------------------------------------------------------

const args = process.argv.slice(2);

function getArg(name: string): string | undefined {
  const prefix = `--${name}=`;
  const found = args.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : undefined;
}

function hasFlag(name: string): boolean {
  return args.includes(`--${name}`);
}

const modeArg = getArg("mode") ?? "compare";
if (modeArg !== "native" && modeArg !== "xml" && modeArg !== "compare") {
  console.error(`Invalid --mode: ${modeArg}. Must be native, xml, or compare.`);
  process.exit(1);
}
const mode: BenchmarkMode = modeArg;

const runsArg = getArg("runs");
const runCount = runsArg ? parseInt(runsArg, 10) : 3;
if (isNaN(runCount) || runCount < 1) {
  console.error(`Invalid --runs: ${runsArg}. Must be a positive integer.`);
  process.exit(1);
}

const skipMcp = hasFlag("skip-mcp");
const baseUrl =
  getArg("base-url") ?? process.env.LLM_BASE_URL ?? "http://localhost:8080";

// ---------------------------------------------------------------------------
// Color helpers
// ---------------------------------------------------------------------------

const GREEN = "\x1b[32m";
const RED = "\x1b[31m";
const YELLOW = "\x1b[33m";
const CYAN = "\x1b[36m";
const DIM = "\x1b[2m";
const RESET = "\x1b[0m";

function formatMs(ms: number): string {
  return ms < 1000 ? `${ms.toFixed(0)}ms` : `${(ms / 1000).toFixed(2)}s`;
}

// ---------------------------------------------------------------------------
// Model info fetch (for banner)
// ---------------------------------------------------------------------------

async function getModelInfo(): Promise<{ id: string; params: string; contextSize: number }> {
  try {
    const res = await fetch(`${baseUrl}/v1/models`, {
      signal: AbortSignal.timeout(5000),
    });
    const data = (await res.json()) as {
      data: Array<{ id: string; meta?: { n_params?: number; n_ctx_train?: number } }>;
    };
    const model = data.data[0];
    const params = model?.meta?.n_params;
    const ctx = model?.meta?.n_ctx_train ?? 0;
    const paramsStr = params ? `${(params / 1e9).toFixed(1)}B` : "unknown";
    return { id: model?.id ?? "unknown", params: paramsStr, contextSize: ctx };
  } catch {
    return { id: "unknown", params: "unknown", contextSize: 0 };
  }
}

// ---------------------------------------------------------------------------
// Console-printing onEvent callback
// ---------------------------------------------------------------------------

interface SummaryAccumulator {
  native?: {
    passed: number;
    total: number;
    avgTtftMs: number;
    avgTokensPerSecond: number;
    totalPromptTokens: number;
    totalCompletionTokens: number;
  };
  xml?: {
    passed: number;
    total: number;
    avgTtftMs: number;
    avgTokensPerSecond: number;
    totalPromptTokens: number;
    totalCompletionTokens: number;
  };
}

let anyFailed = false;
const summaries: SummaryAccumulator = {};

function onEvent(event: BenchmarkEvent): void {
  switch (event.type) {
    case "test_start": {
      process.stdout.write(
        `  ${DIM}[${event.index}/${event.total}]${RESET} ${event.name}... `,
      );
      break;
    }

    case "test_result": {
      if (!event.passed) anyFailed = true;

      const statusColor = event.passed ? GREEN : RED;
      const status = event.passed ? "PASS" : "FAIL";
      console.log(
        `${statusColor}${status}${RESET}  TTFT: ${formatMs(event.ttftMs)}  ` +
          `${event.tokensPerSecond.toFixed(1)} t/s  ` +
          `(${event.promptTokens}->${event.completionTokens} tokens)` +
          (event.thinkingTokens > 0
            ? `  thinking: ${event.thinkingTokens} words`
            : "") +
          (event.toolCallCount > 0
            ? `  tools: ${event.toolCallCount}`
            : ""),
      );

      if (event.notes.length > 0) {
        for (const note of event.notes) {
          console.log(`    ${YELLOW}-> ${note}${RESET}`);
        }
      }
      break;
    }

    case "summary": {
      summaries[event.mode] = {
        passed: event.passed,
        total: event.total,
        avgTtftMs: event.avgTtftMs,
        avgTokensPerSecond: event.avgTokensPerSecond,
        totalPromptTokens: event.totalPromptTokens,
        totalCompletionTokens: event.totalCompletionTokens,
      };
      break;
    }

    case "done": {
      console.log(`\n  ${DIM}Results saved: ${event.resultFile}${RESET}`);
      break;
    }

    case "error": {
      anyFailed = true;
      console.error(`\n  ${RED}ERROR: ${event.message}${RESET}`);
      break;
    }
  }
}

// ---------------------------------------------------------------------------
// Summary table printer
// ---------------------------------------------------------------------------

function printSummaryTable(): void {
  console.log("\n" + "=".repeat(80));
  console.log("  SUMMARY");
  console.log("=".repeat(80));

  if (mode === "compare" && summaries.native && summaries.xml) {
    // Compare mode: side-by-side with deltas
    const n = summaries.native;
    const x = summaries.xml;

    const ttftDelta = x.avgTtftMs - n.avgTtftMs;
    const tpsDelta = x.avgTokensPerSecond - n.avgTokensPerSecond;
    const ttftSign = ttftDelta >= 0 ? "+" : "";
    const tpsSign = tpsDelta >= 0 ? "+" : "";

    console.log();
    console.log(
      `  ${"".padEnd(24)} ${CYAN}${"NATIVE".padEnd(18)}${"XML".padEnd(18)}${"DELTA"}${RESET}`,
    );
    console.log(`  ${"".padEnd(24)} ${"------".padEnd(18)}${"---".padEnd(18)}${"-----"}`);

    console.log(
      `  ${"Tests passed".padEnd(24)} ${`${n.passed}/${n.total}`.padEnd(18)}${`${x.passed}/${x.total}`.padEnd(18)}`,
    );
    console.log(
      `  ${"Avg TTFT".padEnd(24)} ${formatMs(n.avgTtftMs).padEnd(18)}${formatMs(x.avgTtftMs).padEnd(18)}${ttftSign}${formatMs(Math.abs(ttftDelta))}`,
    );
    console.log(
      `  ${"Avg speed".padEnd(24)} ${`${n.avgTokensPerSecond.toFixed(1)} t/s`.padEnd(18)}${`${x.avgTokensPerSecond.toFixed(1)} t/s`.padEnd(18)}${tpsSign}${Math.abs(tpsDelta).toFixed(1)} t/s`,
    );
    console.log(
      `  ${"Prompt tokens".padEnd(24)} ${String(n.totalPromptTokens).padEnd(18)}${String(x.totalPromptTokens).padEnd(18)}${x.totalPromptTokens > n.totalPromptTokens ? "+" : ""}${x.totalPromptTokens - n.totalPromptTokens}`,
    );
    console.log(
      `  ${"Completion tokens".padEnd(24)} ${String(n.totalCompletionTokens).padEnd(18)}${String(x.totalCompletionTokens).padEnd(18)}${x.totalCompletionTokens > n.totalCompletionTokens ? "+" : ""}${x.totalCompletionTokens - n.totalCompletionTokens}`,
    );
  } else {
    // Single-mode summary
    const modeKeys = Object.keys(summaries) as Array<"native" | "xml">;
    for (const m of modeKeys) {
      const s = summaries[m]!;
      console.log();
      console.log(`  ${CYAN}${m.toUpperCase()} MODE${RESET}`);
      console.log(`  Tests passed:       ${s.passed}/${s.total} (${((s.passed / s.total) * 100).toFixed(0)}%)`);
      console.log(`  Avg TTFT:           ${formatMs(s.avgTtftMs)}`);
      console.log(`  Avg speed:          ${s.avgTokensPerSecond.toFixed(1)} t/s`);
      console.log(
        `  Total tokens:       ${s.totalPromptTokens} prompt + ${s.totalCompletionTokens} completion`,
      );
    }
  }

  console.log("\n" + "=".repeat(80));
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const model = await getModelInfo();

  // Print banner
  console.log("=".repeat(80));
  console.log("  Tool Mode Benchmark (native vs XML)");
  console.log("=".repeat(80));
  console.log(`  Target:  ${baseUrl}`);
  console.log(`  Model:   ${model.id}`);
  console.log(`  Params:  ${model.params}`);
  console.log(`  Context: ${model.contextSize.toLocaleString()} tokens`);
  console.log(`  Mode:    ${mode}`);
  console.log(`  Runs:    ${runCount}`);
  console.log(`  MCP:     ${skipMcp ? "skipped" : "included"}`);
  console.log(`  Time:    ${new Date().toISOString()}`);
  console.log("=".repeat(80));
  console.log();
  console.log(
    `  ${YELLOW}WARNING: Ensure no benchmark is running in the UI before starting.${RESET}`,
  );
  console.log();

  const abortCtrl = new AbortController();
  process.on("SIGINT", () => { abortCtrl.abort(); });
  process.on("SIGTERM", () => { abortCtrl.abort(); });

  await runToolModeBenchmark(
    {
      baseUrl,
      mode,
      runCount,
      skipMcp,
      signal: abortCtrl.signal,
      source: "cli",
    },
    onEvent,
  );

  printSummaryTable();

  if (anyFailed) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Benchmark failed:", err);
  process.exit(2);
});
