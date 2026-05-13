/**
 * round/roundState.ts
 *
 * RoundStateStore class and round-scoped constants/helpers.
 */

import { LIMITS } from "../../../config/limits.js";
import { StuckDetector } from "../stuckDetector.js";
import { ReadCache } from "./readCache.js";
import type { ChatMessage } from "../../../types/index.js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Max characters for tool result content stored in message history. */
export const MAX_TOOL_RESULT_CHARS = LIMITS.maxToolResultChars;

/** Higher limit for discovery/meta-tool results that list available tools. */
export const MAX_DISCOVERY_RESULT_CHARS = LIMITS.maxDiscoveryResultChars;

/** After this many tool-calling rounds, inject a wrap-up nudge asking the
 *  model to stop gathering information and present its answer. */
export const WRAP_UP_NUDGE_ROUND = LIMITS.wrapUpNudgeRound;

/** Tool names whose results should use the higher discovery limit. */
export const DISCOVERY_TOOLS = new Set([
  "discover_tools",
  "find_tool",
  "run_code",
  "mcp_airis_airis_find",
  "mcp_airis_airis_schema",
  "mcp_airis_airis_exec",
]);

/** Check if an exec_command invocation is a CLI discovery command (ocli/mcp2cli). */
export function isCliDiscoveryCommand(command?: string): boolean {
  if (!command) return false;
  return (
    /^\s*ocli\s+commands(\s|$)/.test(command) ||
    /^\s*ocli\s+\w+\s+--help\s*$/.test(command) ||
    /^\s*mcp2cli\s+--mcp\s+\S+\s+--list(\s|$)/.test(command) ||
    /^\s*mcp2cli\s+--mcp\s+\S+\s+--transport\s+\S+\s+--list(\s|$)/.test(command) ||
    /^\s*mcp2cli\s+--mcp\s+\S+\s+[a-zA-Z0-9_-]+\s+--help\s*$/.test(command)
  );
}

// ---------------------------------------------------------------------------
// RoundStateStore
// ---------------------------------------------------------------------------

/**
 * Mutable state shared across rounds in the orchestration loop.
 *
 * Owns every field that used to live on the `RoundState` struct. All
 * mutations happen via methods so callers can no longer reach in and
 * assign fields directly. Three content-update verbs are exposed because
 * the live code uses three distinct patterns:
 *   - `appendContent(delta)` for streaming chunks (was `+= delta`)
 *   - `rollbackContent(n)` for tool-call leakage rollback (was `slice(0, -n)`)
 *   - `replaceContent(text)` for the thinking-rescue overwrite
 */
export class RoundStateStore {
  private _messages: ChatMessage[];
  private _streamClosed = false;
  private _isFollowUpRound = false;
  private _roundNumber = 0;
  private _totalContentChars = 0;
  private _finalAssistantContent = "";
  private _accumulatedThinking = "";
  private readonly _usedToolNames = new Set<string>();
  private readonly _stuckDetector: StuckDetector;
  private _scrapeFailures = 0;
  private _scrapeWarningInjected = false;
  private readonly _failedToolCallKeys = new Set<string>();
  /** (fingerprint → round numbers it appeared in) for anti-thrash detection (Phase B1). */
  private readonly _toolCallFingerprints = new Map<string, number[]>();
  /** Tracks whether the redundant-tool nudge has already fired this request. */
  private _redundantNudgeFired = false;
  /** Tracks whether the read-loop nudge (D2) has already fired this request. */
  private _readLoopNudgeFired = false;
  /** Per-request file-read cache (Phase B1). Resets per user prompt because
   *  RoundStateStore is request-scoped. */
  private readonly _readCache: ReadCache;
  /** Successful write fingerprints by (canonicalPath → round) (Phase C2). */
  private readonly _writeFingerprints = new Map<string, { round: number; fingerprint: string }>();
  /** Read-loop pressure tracking (Phase D2): per-round successful read counts
   *  and the set of unique canonical paths read. The orchestrator pushes a new
   *  empty bucket each round via {@link startReadRoundBucket}. */
  private readonly _readRoundBuckets: Array<{ count: number; paths: Set<string> }> = [];
  /** Telemetry counters for Phase B/C (mirrored into RequestTelemetry at
   *  request end). */
  private _readCacheHits = 0;
  private _readCacheReceiptsReturned = 0;
  private _parallelBatchDuplicatesPrevented = 0;

  constructor(initialMessages: ChatMessage[]) {
    this._messages = initialMessages;
    this._stuckDetector = new StuckDetector();
    this._readCache = new ReadCache();
  }

  // --- messages ---
  /** Returns the live messages array. Callers may mutate it (e.g. push)
   *  but should prefer {@link appendMessage} when adding a single entry. */
  getMessages(): ChatMessage[] { return this._messages; }
  setMessages(msgs: ChatMessage[]): void { this._messages = msgs; }
  appendMessage(msg: ChatMessage): void { this._messages.push(msg); }

  // --- stream lifecycle ---
  isStreamClosed(): boolean { return this._streamClosed; }
  markStreamClosed(): void { this._streamClosed = true; }

  // --- follow-up flag ---
  isFollowUpRound(): boolean { return this._isFollowUpRound; }
  setFollowUpRound(v: boolean): void { this._isFollowUpRound = v; }

  // --- round number ---
  getRoundNumber(): number { return this._roundNumber; }
  setRoundNumber(n: number): void { this._roundNumber = n; }

  // --- content aggregation ---
  getTotalContentChars(): number { return this._totalContentChars; }
  getFinalAssistantContent(): string { return this._finalAssistantContent; }
  /** Streaming append: extend both the content string and the char counter. */
  appendContent(delta: string): void {
    this._finalAssistantContent += delta;
    this._totalContentChars += delta.length;
  }
  /** Roll back the last `chars` of streamed content (used when tool-call
   *  leakage was forwarded via delta.content but should not persist). */
  rollbackContent(chars: number): void {
    if (chars <= 0) return;
    this._finalAssistantContent = this._finalAssistantContent.slice(0, -chars);
    this._totalContentChars = Math.max(0, this._totalContentChars - chars);
  }
  /** Replace the entire content (used by the thinking-rescue path). */
  replaceContent(content: string): void {
    this._finalAssistantContent = content;
    this._totalContentChars = content.length;
  }

  // --- thinking (append-only) ---
  getAccumulatedThinking(): string { return this._accumulatedThinking; }
  appendThinking(text: string): void { this._accumulatedThinking += text; }

  // --- used tool names ---
  getUsedToolNames(): ReadonlySet<string> { return this._usedToolNames; }
  hasUsedToolName(name: string): boolean { return this._usedToolNames.has(name); }
  addUsedToolName(name: string): void { this._usedToolNames.add(name); }

  // --- stuck detector ---
  getStuckDetector(): StuckDetector { return this._stuckDetector; }

  // --- scrape failure tracking ---
  getScrapeFailures(): number { return this._scrapeFailures; }
  incrementScrapeFailures(): void { this._scrapeFailures++; }
  resetScrapeFailures(): void { this._scrapeFailures = 0; }
  isScrapeWarningInjected(): boolean { return this._scrapeWarningInjected; }
  markScrapeWarningInjected(): void { this._scrapeWarningInjected = true; }

  // --- failed tool-call dedup keys ---
  hasFailedToolCallKey(key: string): boolean { return this._failedToolCallKeys.has(key); }
  addFailedToolCallKey(key: string): void { this._failedToolCallKeys.add(key); }

  // --- tool-call fingerprints (anti-thrash, Phase B1) ---
  /** Record a tool-call fingerprint in the current round. */
  recordToolCallFingerprint(fingerprint: string, roundNumber: number): void {
    const existing = this._toolCallFingerprints.get(fingerprint);
    if (existing) existing.push(roundNumber);
    else this._toolCallFingerprints.set(fingerprint, [roundNumber]);
  }
  /** Return prior round numbers in which `fingerprint` was seen, or [] when fresh. */
  getFingerprintHistory(fingerprint: string): readonly number[] {
    return this._toolCallFingerprints.get(fingerprint) ?? [];
  }
  isRedundantNudgeFired(): boolean { return this._redundantNudgeFired; }
  markRedundantNudgeFired(): void { this._redundantNudgeFired = true; }

  // --- read-loop nudge (Phase D2) ---
  isReadLoopNudgeFired(): boolean { return this._readLoopNudgeFired; }
  markReadLoopNudgeFired(): void { this._readLoopNudgeFired = true; }

  // --- read cache (Phase B1) ---
  getReadCache(): ReadCache { return this._readCache; }

  // --- write fingerprints (Phase C2) ---
  recordWriteFingerprint(canonicalPath: string, fingerprint: string, round: number): void {
    this._writeFingerprints.set(canonicalPath, { round, fingerprint });
  }
  getRecentWriteFingerprint(canonicalPath: string): { round: number; fingerprint: string } | undefined {
    return this._writeFingerprints.get(canonicalPath);
  }

  // --- read-loop bucketing (Phase D2) ---
  startReadRoundBucket(): void {
    this._readRoundBuckets.push({ count: 0, paths: new Set() });
    // Keep at most 4 buckets (rolling window) so memory stays bounded.
    while (this._readRoundBuckets.length > 4) this._readRoundBuckets.shift();
  }
  recordReadInCurrentRound(canonicalPath: string): void {
    const bucket = this._readRoundBuckets[this._readRoundBuckets.length - 1];
    if (!bucket) return;
    bucket.count++;
    bucket.paths.add(canonicalPath);
  }
  /** Returns (totalReads, uniquePaths) across the last `n` rounds. */
  getReadLoopWindow(n: number): { totalReads: number; uniquePaths: number } {
    const window = this._readRoundBuckets.slice(-n);
    let totalReads = 0;
    const paths = new Set<string>();
    for (const b of window) {
      totalReads += b.count;
      for (const p of b.paths) paths.add(p);
    }
    return { totalReads, uniquePaths: paths.size };
  }

  // --- telemetry counters (Phase B/C) ---
  incrementReadCacheHits(): void { this._readCacheHits++; }
  getReadCacheHits(): number { return this._readCacheHits; }
  incrementReadCacheReceipts(): void { this._readCacheReceiptsReturned++; }
  getReadCacheReceipts(): number { return this._readCacheReceiptsReturned; }
  incrementParallelBatchDuplicatesPrevented(): void { this._parallelBatchDuplicatesPrevented++; }
  getParallelBatchDuplicatesPrevented(): number { return this._parallelBatchDuplicatesPrevented; }
}
