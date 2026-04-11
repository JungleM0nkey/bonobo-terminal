/**
 * Benchmark result store — manages benchmark result files on disk.
 *
 * Provides listing, retrieval, and deletion of toolmode benchmark JSON files,
 * plus a concurrency guard to prevent overlapping benchmark runs.
 */

import { join, resolve } from "path";
import { readdirSync, readFileSync, unlinkSync, existsSync } from "fs";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("benchmarkResultStore");

const RESULTS_DIR = join(import.meta.dir, "../../benchmarks/results");

/** Module-level concurrency guard — only one benchmark may run at a time. */
let isRunning = false;

export interface BenchmarkResultMeta {
  filename: string;
  model: string;
  params: string;
  timestamp: string | null;
  mode: string;
  source: string;
  partial: boolean;
  completedTests: number;
  summary: Record<string, unknown>;
}

export interface BenchmarkResult {
  [key: string]: unknown;
}

/** Returns the results directory path. */
export function getResultsDir(): string {
  return RESULTS_DIR;
}

/**
 * Attempt to acquire the benchmark concurrency lock.
 * Returns true if acquired, false if a benchmark is already running.
 */
export function acquireBenchmarkLock(): boolean {
  if (isRunning) return false;
  isRunning = true;
  return true;
}

/** Release the benchmark concurrency lock. */
export function releaseBenchmarkLock(): void {
  isRunning = false;
}

/**
 * Validate a filename against path traversal attacks.
 * Returns the resolved file path if valid, or null if invalid.
 */
function validateFilename(filename: string): string | null {
  if (filename.includes("..") || !filename.endsWith(".json")) {
    return null;
  }

  const filePath = join(RESULTS_DIR, filename);
  if (!resolve(filePath).startsWith(resolve(RESULTS_DIR) + "/")) {
    return null;
  }

  return filePath;
}

/** List all benchmark result files with summary metadata, newest first. */
export function listBenchmarkResults(): BenchmarkResultMeta[] {
  if (!existsSync(RESULTS_DIR)) {
    return [];
  }

  const files = readdirSync(RESULTS_DIR)
    .filter((f) => f.startsWith("toolmode_") && f.endsWith(".json"))
    .sort()
    .reverse();

  return files.map((filename) => {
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
}

/**
 * Read and parse a benchmark result file.
 * Returns the parsed JSON, or null if the filename is invalid or file doesn't exist.
 * Throws on read/parse errors (caller should handle).
 */
export function getBenchmarkResult(filename: string): { data: BenchmarkResult } | { error: string; status: number } {
  const filePath = validateFilename(filename);
  if (!filePath) {
    return { error: "Invalid filename", status: 400 };
  }
  if (!existsSync(filePath)) {
    return { error: "File not found", status: 404 };
  }

  try {
    const raw = readFileSync(filePath, "utf-8");
    const data = JSON.parse(raw) as BenchmarkResult;
    return { data };
  } catch {
    return { error: "Failed to read result file", status: 500 };
  }
}

/**
 * Delete a benchmark result file.
 * Returns a success/error result object.
 */
export function deleteBenchmarkResult(filename: string): { ok: true } | { error: string; status: number } {
  const filePath = validateFilename(filename);
  if (!filePath) {
    return { error: "Invalid filename", status: 400 };
  }
  if (!existsSync(filePath)) {
    return { error: "File not found", status: 404 };
  }

  try {
    unlinkSync(filePath);
    log.info(`Deleted benchmark result: ${filename}`);
    return { ok: true };
  } catch {
    return { error: "Failed to delete", status: 500 };
  }
}
