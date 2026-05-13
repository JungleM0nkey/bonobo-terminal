/**
 * chatOrchestrator.ts
 *
 * High-level multi-round streaming + tool-calling loop.  Both `/chat` and
 * `/chat/upload` route handlers call `orchestrateChat()` after request
 * parsing and validation.
 *
 * Per-round stream execution is delegated to roundExecutor.ts.
 * LLM fallback / retry logic is delegated to fallbackRouter.ts.
 * Pre-orchestration context assembly lives in orchestrationPrep.ts.
 */

import type { ToolSelectionMeta } from "../tools/toolRouter.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";
import { emitChatEvent } from "./sseEmitter.js";
import { llamaManager } from "../llama/index.js";
import type { ModelPreset } from "../../config/modelPresets.js";
import type { ChatMessage, ToolDefinition } from "../../types/index.js";
import { startRequest, endRequest, recordMaxRoundsHit, recordFinishRate } from "../telemetryCollector.js";
import {
  finalizeStream,
  type SamplingParams,
} from "./orchestrationPrep.js";
import { RoundStateStore } from "./roundExecutor.js";
import {
  SYSTEM_PROMPT_HEAD_LIMIT,
  resolveMaxRounds,
} from "./shared/orchestratorConstants.js";
import { RetryBudget } from "./shared/retryBudget.js";
import { runRoundLoop } from "./roundLoop.js";
import { runFinalizationRound } from "./loop/runFinalizationRound.js";
import { EMPTY_SYNTHESIS_BANNER } from "./shared/orchestratorMessages.js";
import { clearApproveAllForTurn } from "../../ws/approvalHandler.js";
import { matchesScaffold } from "../../config/taskPatterns.js";

const log = createLogger("orchestrator");

// Re-export prepareOrchestration and related types/functions so that
// existing consumers (e.g. chat.ts) can keep importing from this module.
export {
  prepareOrchestration,
  getActivePreset,
  type PreOrchestrationParams,
  type PreOrchestrationResult,
  type SamplingParams,
} from "./orchestrationPrep.js";

// ---------------------------------------------------------------------------
// Orchestration interface & main function
// ---------------------------------------------------------------------------

/** Request-shaped inputs (model, tools, sampling, user message). */
export interface RequestInputs {
  /** Pre-assembled messages array (system + history + user). */
  messages: ChatMessage[];
  /** The raw user message text (used for tool selection, trimming query, etc.). */
  userMessage: string;
  /** Sampling parameters from the request. */
  samplingParams: SamplingParams;
  /** Model identifier override (from request body). */
  model?: string;
  /** Whether native (OpenAI-style) tool calling is enabled. */
  nativeTools: boolean;
  /** Selected tools for this request. */
  tools: ToolDefinition[];
  /** Resolved model preset (local or remote), or null. */
  preset: ModelPreset | null;
  /** Remote provider config, or undefined for local models. */
  remoteConfig: { baseUrl: string; authHeader: string; modelId: string } | undefined;
  /** Plan-First Workflow flag — threaded to FallbackContext for remote→local fallback. */
  planMode?: boolean;
  /** Path to a user-uploaded image file on disk (from /chat/upload). Tools can use this instead of extracting base64. */
  uploadedImagePath?: string;
  /** Per-request override for the streaming-round budget. Resolved against
   *  `MAX_ROUNDS` default + `BONOBO_MAX_ROUNDS_CEILING` clamp. Phase B
   *  of the multi-step finish-rate roadmap. */
  maxRounds?: number;
}

/** Session-shaped context (cwd, repomap, SSH/terminal/memory). */
export interface SessionContext {
  /** Session working directory. */
  cwd: string;
  /** Serialised session state string (or undefined). */
  sessionState?: string;
  /** Repository map string (or undefined). */
  repomap?: string;
  /** SSH context string (or undefined). */
  sshContext?: string;
  /** Terminal context string (or undefined). */
  terminalContext?: string;
  /** Memory context from Qdrant (or undefined). */
  memoryContext?: string;
}

/** Orchestration metadata (conversation ID, logging, SSE, telemetry hints). */
export interface OrchestrationMeta {
  /** Conversation / session identifier. */
  conversationId: string;
  /** Log prefix for console messages, e.g. "[chat]" or "[chat/upload]". */
  logTag: string;
  /** Hono SSE stream's writeSSE helper -- the orchestrator writes all events through this. */
  writeSSE: (data: string) => Promise<void>;
  /** Tool selection metadata for telemetry. */
  toolSelectionMeta?: ToolSelectionMeta;
  /** Length of CLI tool context injected into system prompt (0 when gated out). */
  cliToolContextLength?: number;
  /** Task pattern IDs injected into the system prompt (for telemetry). */
  patternsInjected?: string[];
  /** Optional request-scoped abort signal. When the SSE stream's `onAbort`
   *  fires (client disconnected), this signal is aborted; the orchestrator
   *  forwards it to every per-round `AbortController` so in-flight LLM
   *  fetches are cancelled within one event tick instead of waiting for
   *  the next `writeSSE` to throw. */
  clientAbortSignal?: AbortSignal;
}

/** Everything the orchestrator needs from the route handler, grouped by concern. */
export interface ChatOrchestrationParams {
  inputs: RequestInputs;
  session: SessionContext;
  meta: OrchestrationMeta;
}

/**
 * Run the multi-round streaming + tool-calling loop.
 *
 * This is the core of both `/chat` and `/chat/upload` handlers, extracted
 * so the route files only deal with request parsing / validation.
 *
 * The function writes SSE events directly via `params.writeSSE` and returns
 * when the stream is complete (either the LLM finished, max rounds hit, or
 * the client disconnected).
 */
export async function orchestrateChat(params: ChatOrchestrationParams): Promise<void> {
  const { inputs, session, meta } = params;
  const {
    messages,
    userMessage,
    samplingParams,
    model,
    nativeTools,
    tools,
    preset,
    remoteConfig,
    planMode,
    uploadedImagePath,
    maxRounds: requestedMaxRounds,
  } = inputs;

  const { effective: effectiveMaxRounds, clamped: maxRoundsClamped } =
    resolveMaxRounds(requestedMaxRounds);
  if (requestedMaxRounds !== undefined && requestedMaxRounds !== effectiveMaxRounds) {
    log.warn(
      `${meta.logTag} maxRounds requested=${requestedMaxRounds} clamped=${maxRoundsClamped} effective=${effectiveMaxRounds}`,
      meta.conversationId,
    );
  }
  const {
    cwd,
    sessionState,
    repomap,
    sshContext,
    terminalContext,
    memoryContext,
  } = session;
  const {
    conversationId,
    logTag,
    writeSSE: rawWriteSSE,
    toolSelectionMeta,
    cliToolContextLength,
    patternsInjected,
    clientAbortSignal,
  } = meta;

  // Clear any turn-scoped "approve all" flag from the previous turn. The
  // flag is intentionally scoped to a single user turn so a session-wide
  // bypass requires deliberate re-confirmation on each new prompt.
  clearApproveAllForTurn(conversationId);

  const softBudget = (preset && !preset.remote)
    ? (preset.softContextBudget ?? Math.floor(preset.contextSize / 2))
    : 0;

  const initialMessages = [...messages];
  const isLocalRequest = !remoteConfig;
  const accumulatedUsage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  const retryBudget = new RetryBudget(); // Single-shot budgets for nudge & truncation retries

  // Shared mutable state for the round executor
  const roundState = new RoundStateStore(initialMessages);

  // Phase C2: when the client disconnects mid-stream, mark the round state
  // closed so the loop's stream-closed gate trips on the next iteration. The
  // signal itself is also forwarded to per-round abort controllers so any
  // in-flight LLM fetch is cancelled within an event tick.
  if (clientAbortSignal) {
    if (clientAbortSignal.aborted) {
      roundState.markStreamClosed();
    } else {
      clientAbortSignal.addEventListener(
        "abort",
        () => {
          roundState.markStreamClosed();
        },
        { once: true },
      );
    }
  }

  // --- Telemetry ---
  const reqTelemetry = startRequest(conversationId, {
    presetId: preset?.id ?? "unknown",
    presetLabel: preset?.label ?? "unknown",
    remote: !!remoteConfig,
    nativeToolCalling: nativeTools,
    modelId: remoteConfig?.modelId ?? model ?? "local",
    systemPromptLength: typeof initialMessages[0]?.content === "string" ? initialMessages[0].content.length : 0,
    systemPromptHead: typeof initialMessages[0]?.content === "string" ? initialMessages[0].content.slice(0, SYSTEM_PROMPT_HEAD_LIMIT) : undefined,
    cliToolContextLength: cliToolContextLength ?? 0,
    toolsSelected: tools.map((t) => t.name),
    toolTriggersFired: toolSelectionMeta?.triggersFired ?? [],
    patternsInjected: patternsInjected ?? [],
    mcpToolsCount: toolSelectionMeta?.mcpToolsCount ?? 0,
    discoverableCount: toolSelectionMeta?.discoverableCount ?? 0,
    toolCap: toolSelectionMeta?.toolCap ?? 16,
  });

  // Pair-event for the finish-rate `finish-rate` log emitted in the finally
  // block. Lets operators correlate a start with its outcome by requestId
  // when chasing a hung request that never emitted finish.
  log.debug(
    `${logTag} ${JSON.stringify({
      event: "finish-rate-start",
      requestId: reqTelemetry.requestId,
      effectiveMaxRounds,
      maxRoundsClamped,
      preset: reqTelemetry.presetId,
      remote: !!remoteConfig,
    })}`,
    conversationId,
  );

  const writeSSE = async (data: string) => {
    if (roundState.isStreamClosed()) return;
    try {
      await rawWriteSSE(data);
    } catch (err) {
      log.warn(`${logTag} SSE write failed, closing stream: ${getErrorMessage(err)}`, conversationId);
      roundState.markStreamClosed();
    }
  };

  // Notify frontend which tools are active for this request
  await emitChatEvent(writeSSE, {
    type: "tools",
    names: tools.map((t) => t.name),
  });
  if (roundState.isStreamClosed()) return;

  // Track whether we've started emitting the terminal frame (`finalizeStream`
  // emits `usage` + `[DONE]`). If finalizeStream throws partway through, the
  // outer catch must NOT re-emit `error` + `[DONE]` -- otherwise the client
  // sees two terminal frames.
  let finalizeAttempted = false;

  // Track in-flight requests for frozen process detection (local models only)
  if (isLocalRequest) llamaManager.markRequestStart();

  // Phase H3 rollup state — populated as we proceed and recorded once in
  // the finally block so every exit path (clean, max_rounds, errored,
  // aborted, thrown) lands in /api/system/finish-rate-stats.
  let outcomeKind: "finalized" | "errored" | "aborted" | "max_rounds" | "thrown" = "thrown";
  let synthesisProduced = false;

  try {
    const loopDeps = {
      roundState,
      retryBudget,
      reqTelemetry,
      accumulatedUsage,
      tools,
      nativeTools,
      samplingParams,
      model,
      remoteConfig,
      preset,
      planMode,
      uploadedImagePath,
      userMessage,
      cwd,
      sessionState,
      repomap,
      sshContext,
      terminalContext,
      memoryContext,
      conversationId,
      logTag,
      writeSSE,
      softBudget,
      isLocalRequest,
      effectiveMaxRounds,
      clientAbortSignal,
    };
    const outcome = await runRoundLoop(loopDeps);
    outcomeKind = outcome.kind;

    if (outcome.kind === "errored") {
      endRequest(reqTelemetry);
      return;
    }

    if (outcome.kind === "aborted") {
      // Client disconnected mid-stream. The round loop already broke out;
      // skip finalization and the terminal frame (stream is closed anyway).
      log.debug(`${logTag} Round loop aborted by client disconnect`, conversationId);
      endRequest(reqTelemetry);
      return;
    }

    // Phase A1: when the round loop exhausts MAX_ROUNDS without the model
    // emitting a final answer, run one extra zero-tools synthesis round so
    // the user sees something other than `content: ""`. Telemetry (Phase A2)
    // records the outcome on the request object.
    if (outcome.kind === "max_rounds") {
      log.warn(`${logTag} Max rounds (${effectiveMaxRounds}) exceeded — attempting forced finalization`, conversationId);
      const fin = await runFinalizationRound(loopDeps);
      synthesisProduced = fin.contentLength > 0;
      recordMaxRoundsHit(reqTelemetry, {
        synthesisAttempted: fin.attempted,
        synthesisDurationMs: fin.durationMs,
        synthesisCompletionTokens: Math.ceil(fin.contentLength / 4),
        synthesisProducedContent: synthesisProduced,
        errorMessage: fin.errored ? fin.errorMessage : undefined,
      });
      if (fin.errored) {
        log.warn(`${logTag} max_rounds_synthesis_failed: ${fin.errorMessage ?? "unknown"}`, conversationId);
      } else if (!fin.contentLength) {
        log.warn(`${logTag} max_rounds_synthesis produced empty content`, conversationId);
      }

      // Phase C2: emit the empty-synthesis banner so the user is never left
      // staring at a blank assistant bubble when synthesis fails or returns
      // zero content. Banner is appended to the assistant content so it's
      // visible in the chat AND persisted by `finalAssistantContent`.
      if (!fin.contentLength) {
        roundState.appendContent(EMPTY_SYNTHESIS_BANNER);
        await emitChatEvent(writeSSE, { type: "content", content: EMPTY_SYNTHESIS_BANNER });
      }

      // Phase D1: emit a structured `max_rounds_hit` event so the frontend can
      // render a "Continue this task" CTA. We surface this BEFORE finalizeStream
      // so the client has the metadata attached to the message in flight.
      const toolMessages = roundState.getMessages().filter((m) => m.role === "tool");
      const lastAssistant = [...roundState.getMessages()].reverse()
        .find((m) => m.role === "assistant");
      const hadPendingToolCalls = !!(lastAssistant
        && Array.isArray((lastAssistant as { tool_calls?: unknown[] }).tool_calls)
        && ((lastAssistant as { tool_calls?: unknown[] }).tool_calls?.length ?? 0) > 0);
      await emitChatEvent(writeSSE, {
        type: "max_rounds_hit",
        roundsUsed: reqTelemetry.rounds.length,
        toolCallsCompleted: toolMessages.length,
        hadPendingToolCalls,
        contentLength: fin.contentLength,
      });
    } else {
      // outcome.kind === "finalized" — the model produced a real reply.
      synthesisProduced = roundState.getFinalAssistantContent().length > 0;
    }

    // Both "finalized" and "max_rounds" emit the final stream events.
    finalizeAttempted = true;
    await finalizeStream({
      accumulatedUsage,
      totalContentChars: roundState.getTotalContentChars(),
      reqTelemetry,
      writeSSE,
      userMessage,
      finalAssistantContent: roundState.getFinalAssistantContent(),
      conversationId,
    });
  } catch (err) {
    const msg = getErrorMessage(err);
    log.error(`${logTag} Unhandled orchestration error: ${msg}`, conversationId);
    if (finalizeAttempted) {
      // A terminal frame is already in-flight via finalizeStream; emitting
      // another `error` + `[DONE]` here would deliver two terminal frames.
      log.error(`${logTag} Skipping double terminal frame (finalizeStream threw mid-emit)`, conversationId);
    } else if (roundState.isStreamClosed()) {
      log.error(`${logTag} Cannot deliver error to client -- stream already closed`, conversationId);
    } else {
      try {
        await emitChatEvent(writeSSE, { type: "error", error: msg });
        await writeSSE("[DONE]");
      } catch { /* stream already closed */ }
    }
    endRequest(reqTelemetry);
  } finally {
    // Phase H3: roll up the multi-step finish-rate fields onto telemetry so
    // /api/system/finish-rate-stats + dump payloads carry them. Runs on
    // every exit path (clean, max_rounds, errored, aborted, thrown) so the
    // sample isn't biased toward only-successful turns.
    const scaffoldHit = matchesScaffold(userMessage ?? "");
    recordFinishRate(reqTelemetry, {
      roundsUsed: reqTelemetry.rounds.length,
      maxRoundsHit: outcomeKind === "max_rounds",
      synthesisProducedContent: synthesisProduced,
      // F3: measure what the regex saw, not what was injected. Patterns can
      // be dropped by budget exhaustion or by a competing trigger — without
      // this, scaffold turns under budget pressure would be under-reported.
      scaffoldHeuristic: scaffoldHit,
    });

    // Phase B/C (2026-05-13): flush read-cache + within-batch dedup counters
    // onto the request telemetry so /dump payloads carry them. Set only when
    // non-zero to keep historical payloads diff-clean.
    const readHits = roundState.getReadCacheHits();
    const readReceipts = roundState.getReadCacheReceipts();
    const batchDups = roundState.getParallelBatchDuplicatesPrevented();
    if (readHits > 0) reqTelemetry.readCacheHits = readHits;
    if (readReceipts > 0) reqTelemetry.readCacheReceiptsReturned = readReceipts;
    if (batchDups > 0) reqTelemetry.parallelBatchDuplicatesPrevented = batchDups;

    // Structured finish-rate log — emitted on every exit path so operators
    // can grep `"event":"finish-rate"` instead of curl'ing the stats
    // endpoint. Severity escalates with the outcome:
    //   - error: outcome=thrown or errored (transport/stream failure)
    //   - warn:  maxRoundsHit (budget exhausted) or empty synthesis on max_rounds
    //   - info:  clean exit (the common case — set LOG_LEVEL=warn to hide)
    const finishEvent = JSON.stringify({
      event: "finish-rate",
      requestId: reqTelemetry.requestId,
      outcome: outcomeKind,
      roundsUsed: reqTelemetry.rounds.length,
      maxRoundsHit: outcomeKind === "max_rounds",
      synthesisProducedContent: synthesisProduced,
      scaffoldHeuristic: scaffoldHit,
      totalDurationMs: reqTelemetry.totalDurationMs,
      preset: reqTelemetry.presetId,
    });
    if (outcomeKind === "thrown" || outcomeKind === "errored") {
      log.error(`${logTag} ${finishEvent}`, conversationId);
    } else if (outcomeKind === "max_rounds") {
      log.warn(`${logTag} ${finishEvent}`, conversationId);
    } else {
      log.info(`${logTag} ${finishEvent}`, conversationId);
    }

    if (isLocalRequest) llamaManager.markRequestEnd();
  }
}

// prepareOrchestration and related types/interfaces have been extracted to
// orchestrationPrep.ts and are re-exported from the top of this file.
