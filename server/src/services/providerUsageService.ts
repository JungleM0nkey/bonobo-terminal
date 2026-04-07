/**
 * Provider Usage Service — cost and token tracking for remote LLM providers.
 *
 * Persists cumulative spend, token counts, and per-provider budget caps
 * to disk via atomic write (tmp + rename). All mutations go through
 * this service so the route layer stays thin.
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { SERVER_DATA_DIR } from "../config/paths.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ProviderUsage {
  /** Total USD spent so far. */
  spent: number;
  /** Budget cap in USD (user-configurable). */
  budget: number;
  /** Cumulative input tokens. */
  inputTokens: number;
  /** Cumulative output tokens. */
  outputTokens: number;
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

const USAGE_PATH = join(SERVER_DATA_DIR, "provider-usage.json");

const DEFAULT_USAGE: ProviderUsage = { spent: 0, budget: 30, inputTokens: 0, outputTokens: 0 };

function loadUsage(): Record<string, ProviderUsage> {
  try {
    if (existsSync(USAGE_PATH)) {
      return JSON.parse(readFileSync(USAGE_PATH, "utf-8"));
    }
  } catch { /* start fresh */ }
  return {};
}

function saveUsage(data: Record<string, ProviderUsage>): void {
  if (!existsSync(SERVER_DATA_DIR)) mkdirSync(SERVER_DATA_DIR, { recursive: true });
  const tmpPath = USAGE_PATH + ".tmp";
  writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf-8");
  renameSync(tmpPath, USAGE_PATH);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Get usage for a single provider (returns defaults if none recorded). */
export function getUsage(provider: string): ProviderUsage {
  const all = loadUsage();
  return all[provider] ?? { ...DEFAULT_USAGE };
}

/** Get usage for all providers. */
export function getAllUsage(): Record<string, ProviderUsage> {
  return loadUsage();
}

/** Record token usage from a completed request and return updated totals. */
export function recordUsage(
  provider: string,
  inputTokens: number,
  outputTokens: number,
  inputPerMillion: number,
  outputPerMillion: number,
): ProviderUsage {
  const cost =
    (inputTokens / 1_000_000) * inputPerMillion +
    (outputTokens / 1_000_000) * outputPerMillion;

  const all = loadUsage();
  const prev = all[provider] ?? { ...DEFAULT_USAGE };
  prev.spent = Math.round((prev.spent + cost) * 1_000_000) / 1_000_000; // avoid float drift
  prev.inputTokens += inputTokens;
  prev.outputTokens += outputTokens;
  all[provider] = prev;
  saveUsage(all);

  return prev;
}

/** Update the budget cap for a provider and return updated totals. */
export function setBudget(provider: string, budget: number): ProviderUsage {
  const all = loadUsage();
  const prev = all[provider] ?? { ...DEFAULT_USAGE };
  prev.budget = budget;
  all[provider] = prev;
  saveUsage(all);

  return prev;
}

/** Reset usage for a provider. */
export function resetUsage(provider: string): void {
  const all = loadUsage();
  delete all[provider];
  saveUsage(all);
}
