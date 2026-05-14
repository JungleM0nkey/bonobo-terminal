/**
 * Operational limits — loaded from server/data/limits.json with env var overlays.
 *
 * JSON file provides defaults. Env vars (where documented in the schema)
 * override at runtime via envNum/envFloat helpers.
 */

import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_PATH = join(__dirname, "../../data/limits.json");

interface LimitsDefaults {
  maxDownloadSizeBytes: number;
  maxReadFileLines: number;
  maxReadTerminalLines: number;
  maxSearchResults: number;
  maxFindResults: number;
  sudoPasswordTtlMs: number;
  localStallTimeoutMs: number;
  remoteStallTimeoutMs: number;
  remoteStallWarnSoftMs?: number;
  remoteStallWarnHardMs?: number;
  localRoundTimeoutMs: number;
  remoteRoundTimeoutMs: number;
  maxToolResultChars: number;
  maxDiscoveryResultChars: number;
  wrapUpNudgeRound: number;
  maxCompletionTokens: number;
  staleThresholdChars: number;
  truncateTargetChars: number;
  llmCompressTimeoutMs: number;
  compactionTriggerRatio: number;
  compactionTargetRatio: number;
  summaryMaxTokens: number;
  chainTimeoutMs: number;
  maxChainCodeBytes: number;
  screenshotsMaxAgeDays: number;
  screenshotsMaxCount: number;
  screenshotsCleanupIntervalHours: number;
  screenshotsFilenamePattern: string;
  updateCheckDebounceMs?: number;
  /** "auto" (default) | "smolvm" | "bwrap". Env var SANDBOX_BACKEND overrides. */
  sandboxBackend?: string;
  /** Idle reaper window for PTY sessions, in ms. Env: BONOBO_PTY_IDLE_MS. */
  ptyIdleTimeoutMs?: number;
}

let defaults: LimitsDefaults;
try {
  const raw = JSON.parse(readFileSync(DATA_PATH, "utf-8")) as LimitsDefaults & { $schema?: unknown };
  defaults = raw;
} catch (err) {
  throw new Error(`Failed to load limits from ${DATA_PATH}: ${err}`);
}

function envNum(key: string, fallback: number): number {
  const v = process.env[key];
  if (v === undefined) return fallback;
  const n = parseInt(v, 10);
  return Number.isNaN(n) ? fallback : n;
}

function envFloat(key: string, fallback: number): number {
  const v = process.env[key];
  if (v === undefined) return fallback;
  const n = parseFloat(v);
  return Number.isNaN(n) ? fallback : n;
}

export const LIMITS = {
  // Download limits
  maxDownloadSizeBytes: envNum("MAX_DOWNLOAD_SIZE_BYTES", defaults.maxDownloadSizeBytes),

  // Read operation bounds
  maxReadFileLines: defaults.maxReadFileLines,
  maxReadTerminalLines: defaults.maxReadTerminalLines,
  maxSearchResults: defaults.maxSearchResults,
  maxFindResults: defaults.maxFindResults,

  // Sudo
  sudoPasswordTtlMs: defaults.sudoPasswordTtlMs,

  // Stall/round timeouts
  localStallTimeoutMs: envNum("LOCAL_STALL_TIMEOUT_MS", defaults.localStallTimeoutMs),
  remoteStallTimeoutMs: envNum("REMOTE_STALL_TIMEOUT_MS", defaults.remoteStallTimeoutMs),
  // Soft + hard idle warning tiers (Phase A1, 2026-05-13). Optional — fall
  // back to disabled (0) when missing so a JSON without them is harmless.
  remoteStallWarnSoftMs: envNum(
    "REMOTE_STALL_WARN_SOFT_MS",
    defaults.remoteStallWarnSoftMs ?? 30_000,
  ),
  remoteStallWarnHardMs: envNum(
    "REMOTE_STALL_WARN_HARD_MS",
    defaults.remoteStallWarnHardMs ?? 60_000,
  ),
  localRoundTimeoutMs: envNum("LOCAL_ROUND_TIMEOUT_MS", defaults.localRoundTimeoutMs),
  remoteRoundTimeoutMs: envNum("REMOTE_ROUND_TIMEOUT_MS", defaults.remoteRoundTimeoutMs),

  // Tool result limits
  maxToolResultChars: defaults.maxToolResultChars,
  maxDiscoveryResultChars: defaults.maxDiscoveryResultChars,
  wrapUpNudgeRound: defaults.wrapUpNudgeRound,

  // Completion
  maxCompletionTokens: defaults.maxCompletionTokens,

  // exec_tool_chain
  chainTimeoutMs: envNum("CHAIN_TIMEOUT_MS", defaults.chainTimeoutMs),
  maxChainCodeBytes: envNum("MAX_CHAIN_CODE_BYTES", defaults.maxChainCodeBytes),

  // Model portal: per-repo debounce for HF update checks (default 1h)
  updateCheckDebounceMs: envNum(
    "UPDATE_CHECK_DEBOUNCE_MS",
    defaults.updateCheckDebounceMs ?? 60 * 60 * 1000,
  ),

  // Context compaction (Layer 1: tool result aging)
  staleThresholdChars: envNum("STALE_THRESHOLD_CHARS", defaults.staleThresholdChars),
  truncateTargetChars: envNum("TRUNCATE_TARGET_CHARS", defaults.truncateTargetChars),
  llmCompressTimeoutMs: envNum("LLM_COMPRESS_TIMEOUT_MS", defaults.llmCompressTimeoutMs),

  // Context compaction (Layer 2: conversation compactor)
  compactionTriggerRatio: envFloat("COMPACTION_TRIGGER_RATIO", defaults.compactionTriggerRatio),
  compactionTargetRatio: envFloat("COMPACTION_TARGET_RATIO", defaults.compactionTargetRatio),
  summaryMaxTokens: envNum("SUMMARY_MAX_TOKENS", defaults.summaryMaxTokens),

  // Screenshots
  screenshotsMaxAgeDays: defaults.screenshotsMaxAgeDays,
  screenshotsMaxCount: defaults.screenshotsMaxCount,
  screenshotsCleanupIntervalHours: defaults.screenshotsCleanupIntervalHours,
  screenshotsFilenamePattern: defaults.screenshotsFilenamePattern,

  // Sandbox backend selector for run_code (auto | smolvm | bwrap).
  // SANDBOX_BACKEND env var beats limits.json beats "auto".
  sandboxBackend: defaults.sandboxBackend ?? "auto",

  // PTY idle reaper window. Default 30min (was previously a hardcoded 2h in
  // ptyManager). BONOBO_PTY_IDLE_MS env beats limits.json.
  ptyIdleTimeoutMs: envNum("BONOBO_PTY_IDLE_MS", defaults.ptyIdleTimeoutMs ?? 30 * 60 * 1000),
} as const;

/** Maximum wall-clock time for a single exec_tool_chain run.
 *  Override with CHAIN_TIMEOUT_MS env var. */
export const CHAIN_TIMEOUT_MS = LIMITS.chainTimeoutMs;

/** Maximum code size in bytes for exec_tool_chain input.
 *  Override with MAX_CHAIN_CODE_BYTES env var. */
export const MAX_CHAIN_CODE_BYTES = LIMITS.maxChainCodeBytes;

/** Per-repo debounce window for HF update checks (default 1h).
 *  Override with UPDATE_CHECK_DEBOUNCE_MS env var — useful when
 *  debugging or manually forcing more frequent checks. */
export const UPDATE_CHECK_DEBOUNCE_MS = LIMITS.updateCheckDebounceMs;
