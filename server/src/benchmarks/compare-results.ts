#!/usr/bin/env bun
/**
 * Compare benchmark results across model runs.
 *
 * Usage: bun run src/benchmarks/compare-results.ts
 *
 * Reads all JSON result files from benchmarks/results/ and produces a
 * side-by-side comparison table.
 */

import { readdirSync, readFileSync } from "fs";
import { join } from "path";

interface BenchmarkReport {
  model: { id: string; params: string; contextSize: number };
  timestamp: string;
  summary: {
    passed: number;
    total: number;
    avgTtftMs: number;
    avgTokensPerSecond: number;
    avgThinkingWords: number;
    totalPromptTokens: number;
    totalCompletionTokens: number;
  };
  results: Array<{
    name: string;
    category: string;
    ttftMs: number;
    totalMs: number;
    promptTokens: number;
    completionTokens: number;
    tokensPerSecond: number;
    thinkingTokens: number;
    contentLength: number;
    passed: boolean;
    notes: string[];
  }>;
}

const resultsDir = join(import.meta.dir, "../../benchmarks/results");

let files: string[];
try {
  files = readdirSync(resultsDir)
    .filter((f) => f.endsWith(".json"))
    .sort();
} catch {
  console.error(`No results directory found at ${resultsDir}`);
  console.error("Run the benchmark first: bun run src/benchmarks/streaming-benchmark.ts");
  process.exit(1);
}

if (files.length === 0) {
  console.error("No benchmark results found.");
  process.exit(1);
}

const reports: BenchmarkReport[] = files.map((f) => {
  const content = readFileSync(join(resultsDir, f), "utf-8");
  return JSON.parse(content) as BenchmarkReport;
});

// Use the most recent run per unique model
const latestByModel = new Map<string, BenchmarkReport>();
for (const r of reports) {
  const key = r.model.id;
  const existing = latestByModel.get(key);
  if (!existing || r.timestamp > existing.timestamp) {
    latestByModel.set(key, r);
  }
}

const models = [...latestByModel.values()].sort((a, b) => a.model.id.localeCompare(b.model.id));

if (models.length < 2) {
  console.log("Only one model found. Run the benchmark with different models to compare.");
  console.log(`Model: ${models[0].model.id} (${models[0].model.params})`);
  console.log(`Score: ${models[0].summary.passed}/${models[0].summary.total}`);
  console.log(`Speed: ${models[0].summary.avgTokensPerSecond} t/s`);
  console.log(`TTFT:  ${models[0].summary.avgTtftMs}ms`);
  process.exit(0);
}

// Print comparison
console.log("=".repeat(100));
console.log("  MODEL COMPARISON");
console.log("=".repeat(100));
console.log();

// Header
const colWidth = 30;
const metricCol = 25;
const header = "Metric".padEnd(metricCol) + models.map((m) => {
  const label = m.model.id.replace(/^.*\//, "").slice(-colWidth);
  return label.padEnd(colWidth);
}).join("");
console.log(header);
console.log("-".repeat(metricCol + colWidth * models.length));

// Summary metrics
const metrics: Array<[string, (r: BenchmarkReport) => string]> = [
  ["Model params", (r) => r.model.params],
  ["Tests passed", (r) => `${r.summary.passed}/${r.summary.total} (${((r.summary.passed / r.summary.total) * 100).toFixed(0)}%)`],
  ["Avg TTFT", (r) => `${r.summary.avgTtftMs}ms`],
  ["Avg speed", (r) => `${r.summary.avgTokensPerSecond} t/s`],
  ["Avg thinking depth", (r) => `${r.summary.avgThinkingWords} words`],
  ["Total prompt tokens", (r) => r.summary.totalPromptTokens.toLocaleString()],
  ["Total completion tokens", (r) => r.summary.totalCompletionTokens.toLocaleString()],
];

for (const [label, fn] of metrics) {
  const line = label.padEnd(metricCol) + models.map((m) => fn(m).padEnd(colWidth)).join("");
  console.log(line);
}

console.log();

// Per-test comparison
console.log("-".repeat(100));
console.log("  PER-TEST RESULTS");
console.log("-".repeat(100));
console.log();

const testNames = models[0].results.map((r) => r.name);
const testCol = 35;
const resCol = Math.floor((100 - testCol) / models.length);

const testHeader = "Test".padEnd(testCol) + models.map((m) => {
  const label = m.model.id.replace(/^.*\//, "").slice(-resCol + 1);
  return label.padEnd(resCol);
}).join("");
console.log(testHeader);
console.log("-".repeat(testCol + resCol * models.length));

for (const testName of testNames) {
  const cells = models.map((m) => {
    const result = m.results.find((r) => r.name === testName);
    if (!result) return "N/A".padEnd(resCol);
    const status = result.passed ? "\x1b[32mPASS\x1b[0m" : "\x1b[31mFAIL\x1b[0m";
    const tps = result.tokensPerSecond > 0 ? `${result.tokensPerSecond.toFixed(0)}t/s` : "";
    // Use raw string length for padding (ANSI codes don't count)
    const cell = `${status} ${tps}`;
    const rawLen = `${"PASS"} ${tps}`.length;
    return cell + " ".repeat(Math.max(0, resCol - rawLen));
  }).join("");

  console.log(testName.slice(0, testCol - 1).padEnd(testCol) + cells);
}

console.log();

// Winner analysis
console.log("-".repeat(100));
console.log("  VERDICT");
console.log("-".repeat(100));
console.log();

if (models.length === 2) {
  const [a, b] = models;
  const aScore = a.summary.passed;
  const bScore = b.summary.passed;
  const aSpeed = a.summary.avgTokensPerSecond;
  const bSpeed = b.summary.avgTokensPerSecond;
  const aTtft = a.summary.avgTtftMs;
  const bTtft = b.summary.avgTtftMs;

  const qualityWinner = aScore > bScore ? a : bScore > aScore ? b : null;
  const speedWinner = aSpeed > bSpeed ? a : bSpeed > aSpeed ? b : null;
  const ttftWinner = aTtft < bTtft ? a : bTtft < aTtft ? b : null;

  console.log(`  Quality: ${qualityWinner ? `${qualityWinner.model.id.replace(/^.*\//, "")} wins (${qualityWinner.summary.passed}/${qualityWinner.summary.total})` : "Tie"}`);
  console.log(`  Speed:   ${speedWinner ? `${speedWinner.model.id.replace(/^.*\//, "")} wins (${speedWinner.summary.avgTokensPerSecond} t/s vs ${speedWinner === a ? bSpeed : aSpeed} t/s)` : "Tie"}`);
  console.log(`  TTFT:    ${ttftWinner ? `${ttftWinner.model.id.replace(/^.*\//, "")} wins (${ttftWinner.summary.avgTtftMs}ms vs ${ttftWinner === a ? bTtft : aTtft}ms)` : "Tie"}`);

  const speedRatio = Math.max(aSpeed, bSpeed) / Math.min(aSpeed, bSpeed);
  const qualityDiff = Math.abs(aScore - bScore);
  console.log();

  if (qualityWinner && speedWinner && qualityWinner !== speedWinner) {
    console.log(`  Trade-off: ${qualityWinner.model.id.replace(/^.*\//, "")} is better quality (+${qualityDiff} tests)`);
    console.log(`             but ${speedWinner.model.id.replace(/^.*\//, "")} is ${speedRatio.toFixed(1)}x faster`);
    if (speedRatio > 3 && qualityDiff <= 2) {
      console.log(`  Recommendation: ${speedWinner.model.id.replace(/^.*\//, "")} — speed difference is large, quality difference is small`);
    } else if (qualityDiff > 3) {
      console.log(`  Recommendation: ${qualityWinner.model.id.replace(/^.*\//, "")} — quality improvement is significant`);
    } else {
      console.log(`  Recommendation: Depends on use case — use bigger model for complex reasoning, smaller for speed`);
    }
  } else if (qualityWinner === speedWinner && qualityWinner) {
    console.log(`  Clear winner: ${qualityWinner.model.id.replace(/^.*\//, "")} — better in both quality and speed`);
  }
}

console.log();
console.log("=".repeat(100));
