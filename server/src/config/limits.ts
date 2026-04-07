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
  maxDownloadSizeBytes: envNum("MAX_DOWNLOAD_SIZE_BYTES", 2 * 1024 * 1024 * 1024),

  // Read operation bounds
  maxReadFileLines: 2000,
  maxReadTerminalLines: 500,
  maxSearchResults: 200,
  maxFindResults: 500,

  // Sudo
  sudoPasswordTtlMs: 10 * 60 * 1000,

  // Stall/round timeouts
  localStallTimeoutMs: envNum("LOCAL_STALL_TIMEOUT_MS", 60_000),
  remoteStallTimeoutMs: envNum("REMOTE_STALL_TIMEOUT_MS", 180_000),
  localRoundTimeoutMs: envNum("LOCAL_ROUND_TIMEOUT_MS", 120_000),
  remoteRoundTimeoutMs: envNum("REMOTE_ROUND_TIMEOUT_MS", 300_000),

  // Tool result limits
  maxToolResultChars: 6000,
  maxDiscoveryResultChars: 16000,
  wrapUpNudgeRound: 6,

  // Completion
  maxCompletionTokens: 2048,

  // Context compaction (Layer 1: tool result aging)
  staleThresholdChars: envNum("STALE_THRESHOLD_CHARS", 1750),
  truncateTargetChars: envNum("TRUNCATE_TARGET_CHARS", 1750),
  llmCompressTimeoutMs: envNum("LLM_COMPRESS_TIMEOUT_MS", 300),

  // Context compaction (Layer 2: conversation compactor)
  compactionTriggerRatio: envFloat("COMPACTION_TRIGGER_RATIO", 0.6),
  compactionTargetRatio: envFloat("COMPACTION_TARGET_RATIO", 0.5),
  summaryMaxTokens: envNum("SUMMARY_MAX_TOKENS", 512),
} as const;
