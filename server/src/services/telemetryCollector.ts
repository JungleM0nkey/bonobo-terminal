/**
 * telemetryCollector.ts
 *
 * Per-conversation ring buffer that accumulates debug telemetry during
 * chat orchestration. Data is stored in process memory and lost on restart.
 * The `/dump` command reads this data via `getTelemetry()`.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ToolCallTelemetry {
  id: string;
  name: string;
  riskTier: string;
  approved: boolean;
  durationMs: number;
  resultStatus: "success" | "error" | "denied";
  resultLength: number;
  /** Tool call arguments (for debugging without relying on bloated messages). */
  arguments?: Record<string, unknown>;
  /** First ~200 chars of error result (only set when resultStatus is "error"). */
  errorMessage?: string;
}

export interface RoundTelemetry {
  roundNumber: number;
  startMs: number;
  durationMs: number;
  ttftMs: number | null;
  promptTokens: number;
  completionTokens: number;
  toolCallsMade: ToolCallTelemetry[];
  finishReason: string;
  // ---------------------------------------------------------------------
  // Stream metrics (Phase E1, 2026-05-13). Optional on the type so
  // existing serialised dumps round-trip; populated by readLLMStream +
  // executeRound on every round.
  // ---------------------------------------------------------------------
  /** Timestamp (Date.now()) of the most recent upstream chunk. null if
   *  no chunk ever arrived (e.g. immediate auth error). */
  lastChunkMs?: number | null;
  /** Raw bytes read from the upstream SSE body. */
  streamByteCount?: number;
  /** Number of parsed SSE events (data: ...) seen during this round. */
  sseEventCount?: number;
  /** How many times the idle watchdog fired during this round. */
  stallWarnCount?: number;
  /** First watchdog escalation seen, if any. */
  firstStallTier?: "soft" | "hard" | null;
  /** Top-5 longest inter-chunk gaps (descending, capped to bound memory). */
  gapsMs?: number[];
}

export interface TrimTelemetry {
  method: "smart" | "basic" | "none";
  tokensBefore: number;
  tokensAfter: number;
  budget: number;
  messagesTotal: number;
  messagesKept: number;
  messagesDropped: number;
  relevanceScores?: Array<{
    groupIndex: number;
    score: number;
    kept: boolean;
    tokenCount: number;
  }>;
  summarizationUsed: boolean;
  toolResultsAged: number;
  compactionFired: boolean;
}

/**
 * Telemetry recorded when the round loop exhausts MAX_ROUNDS without a final
 * answer. Populated by `recordMaxRoundsHit` from chatOrchestrator after the
 * forced finalization round (Phase A1) attempts to synthesize a reply.
 */
export interface MaxRoundsFinalization {
  /** Whether the synthesis round attempted to fire an LLM request at all. */
  synthesisAttempted: boolean;
  /** Wall-clock duration of the synthesis round in ms (0 when not attempted). */
  synthesisDurationMs: number;
  /** Completion token count from the synthesis round (estimated when API omits). */
  synthesisCompletionTokens: number;
  /** Whether synthesis produced at least one content char. */
  synthesisProducedContent: boolean;
  /** Populated when the synthesis round errored out (transport/stream failure). */
  errorMessage?: string;
}

export interface RequestTelemetry {
  requestId: string;
  timestamp: number;

  // Timing
  requestStartMs: number;
  ttftMs: number | null;
  totalDurationMs: number;

  // Model
  presetId: string;
  presetLabel: string;
  remote: boolean;
  nativeToolCalling: boolean;
  modelId: string;

  // System prompt
  systemPromptLength: number;
  /** First ~2000 chars of the system prompt for debugging tool/context injection. */
  systemPromptHead?: string;
  /** Length of CLI tool context injected (0 when keyword-gated out). */
  cliToolContextLength: number;

  // Tool selection
  toolsSelected: string[];
  toolTriggersFired: string[];
  /** Task pattern IDs injected into the system prompt. */
  patternsInjected: string[];
  toolCap: number;
  mcpToolsCount: number;
  /** Number of tools available via find_tool/call_tool discovery. */
  discoverableCount: number;

  // Context trimming
  trim: TrimTelemetry | null;

  // Per-round
  rounds: RoundTelemetry[];

  // Totals
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokens: number;

  /** Populated only when the round loop exits with `max_rounds` (Phase A1+A2). */
  maxRoundsFinalization?: MaxRoundsFinalization;
}

// ---------------------------------------------------------------------------
// Ring buffer
// ---------------------------------------------------------------------------

const MAX_REQUESTS_PER_CONVERSATION = 10;

const store = new Map<string, RequestTelemetry[]>();

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Start tracking a new request. Returns a mutable RequestTelemetry object. */
export function startRequest(
  conversationId: string,
  init: {
    presetId: string;
    presetLabel: string;
    remote: boolean;
    nativeToolCalling: boolean;
    modelId: string;
    systemPromptLength: number;
    systemPromptHead?: string;
    cliToolContextLength: number;
    toolsSelected: string[];
    toolTriggersFired: string[];
    patternsInjected: string[];
    mcpToolsCount: number;
    discoverableCount: number;
    toolCap: number;
  },
): RequestTelemetry {
  const req: RequestTelemetry = {
    requestId: crypto.randomUUID(),
    timestamp: Date.now(),
    requestStartMs: Date.now(),
    ttftMs: null,
    totalDurationMs: 0,
    ...init,
    trim: null,
    rounds: [],
    totalPromptTokens: 0,
    totalCompletionTokens: 0,
    totalTokens: 0,
  };

  let list = store.get(conversationId);
  if (!list) {
    list = [];
    store.set(conversationId, list);
  }
  list.push(req);

  // Enforce ring buffer limit
  if (list.length > MAX_REQUESTS_PER_CONVERSATION) {
    list.shift();
  }

  return req;
}

/** Record first-token timing for the current round. */
export function recordTTFT(req: RequestTelemetry, roundStartMs: number): void {
  const ttft = Date.now() - roundStartMs;
  if (req.rounds.length > 0) {
    const round = req.rounds[req.rounds.length - 1];
    if (round.ttftMs === null) round.ttftMs = ttft;
  }
  // Also set request-level TTFT (first round only)
  if (req.ttftMs === null) req.ttftMs = ttft;
}

/** Start a new round in the request. */
export function startRound(req: RequestTelemetry, roundNumber: number): RoundTelemetry {
  const round: RoundTelemetry = {
    roundNumber,
    startMs: Date.now(),
    durationMs: 0,
    ttftMs: null,
    promptTokens: 0,
    completionTokens: 0,
    toolCallsMade: [],
    finishReason: "unknown",
  };
  req.rounds.push(round);
  return round;
}

/** Finalize a round with usage and finish reason. */
export function endRound(
  round: RoundTelemetry,
  usage: { prompt_tokens: number; completion_tokens: number } | null,
  finishReason: string,
): void {
  round.durationMs = Date.now() - round.startMs;
  if (usage) {
    round.promptTokens = usage.prompt_tokens;
    round.completionTokens = usage.completion_tokens;
  }
  round.finishReason = finishReason;
}

/** Finalize the entire request. */
export function endRequest(req: RequestTelemetry): void {
  req.totalDurationMs = Date.now() - req.requestStartMs;
  // Sum round-level tokens
  for (const round of req.rounds) {
    req.totalPromptTokens += round.promptTokens;
    req.totalCompletionTokens += round.completionTokens;
  }
  req.totalTokens = req.totalPromptTokens + req.totalCompletionTokens;
}

/** Create an export-safe snapshot of request telemetry.
 *  Computes aggregate totals on-the-fly if endRequest() hasn't run yet
 *  (i.e., the request is still in-flight when the dump is exported).
 *
 *  Phase E1: also computes a wall-clock durationMs for any round that
 *  hasn't been finalised yet (durationMs===0), so mid-flight dumps don't
 *  collapse a 194s stalled round to "0ms". The original round object is
 *  not mutated — only the snapshot copy is updated. */
export function snapshotForExport(req: RequestTelemetry): RequestTelemetry {
  const now = Date.now();
  // If endRequest already ran AND no rounds are mid-flight, the live
  // values are accurate — return as-is.
  const hasUnfinalisedRound = req.rounds.some(
    (r) => r.durationMs === 0 && r.startMs > 0,
  );
  if (req.totalDurationMs > 0 && !hasUnfinalisedRound) return req;
  // Compute a live snapshot (deep-copy rounds to avoid mutation leakage)
  const snapshot = {
    ...req,
    rounds: req.rounds.map((r) => ({
      ...r,
      toolCallsMade: [...r.toolCallsMade],
      // If the round is mid-flight (no endRound yet), surface a wall-
      // clock duration computed from startMs. Leaves finalised rounds
      // untouched.
      durationMs:
        r.durationMs === 0 && r.startMs > 0 ? now - r.startMs : r.durationMs,
    })),
  };
  if (req.totalDurationMs === 0) {
    snapshot.totalDurationMs = now - req.requestStartMs;
  }
  snapshot.totalPromptTokens = 0;
  snapshot.totalCompletionTokens = 0;
  for (const round of req.rounds) {
    snapshot.totalPromptTokens += round.promptTokens;
    snapshot.totalCompletionTokens += round.completionTokens;
  }
  snapshot.totalTokens = snapshot.totalPromptTokens + snapshot.totalCompletionTokens;
  return snapshot;
}

/** Classify a thrown round error into a `finishReason` string suitable
 *  for telemetry. Mirrors `classifyAndReportStreamError`'s categories but
 *  also runs for errors that bubble past it (parser death, unknown).
 *
 *  Phase A3 (2026-05-13): replaces the catch-all `"error"` previously
 *  used by `withRoundTelemetry`, so dumps from a stalled round encode
 *  *what* failed rather than collapsing to a single bucket. */
export function classifyRoundError(err: unknown): string {
  if (err instanceof DOMException) {
    if (err.name === "TimeoutError") return "timeout";
    if (err.name === "AbortError") return "aborted";
  }
  if (err instanceof SyntaxError) return "parse_error";
  if (!(err instanceof Error)) return "error";
  const msg = err.message;
  if (/stalled/i.test(msg)) return "stalled";
  if (/aborted|terminated|client disconnect|round timeout/i.test(msg)) {
    return "aborted";
  }
  return "error";
}

/** Record context trimming info. */
export function recordTrim(req: RequestTelemetry, trim: TrimTelemetry): void {
  req.trim = trim;
}

/** Record a tool call execution within the current round. */
export function recordToolCall(round: RoundTelemetry, tc: ToolCallTelemetry): void {
  round.toolCallsMade.push(tc);
}

/** Get all telemetry for a conversation. */
export function getTelemetry(conversationId: string): RequestTelemetry[] {
  return store.get(conversationId) ?? [];
}

/** Clear telemetry for a conversation (e.g., on /clear). */
export function clearTelemetry(conversationId: string): void {
  store.delete(conversationId);
}

/** Record the outcome of the forced finalization round on a `max_rounds` exit. */
export function recordMaxRoundsHit(
  req: RequestTelemetry,
  payload: MaxRoundsFinalization,
): void {
  req.maxRoundsFinalization = payload;
}
