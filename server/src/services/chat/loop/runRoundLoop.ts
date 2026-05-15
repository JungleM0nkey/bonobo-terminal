/**
 * loop/runRoundLoop.ts
 *
 * Main per-round orchestration loop. Runs compression, LLM request,
 * stream execution, telemetry, and post-round decision for each round
 * until the loop terminates.
 */

import { ALWAYS_ON_TOOL_NAMES } from "../../tools/toolRouter.js";
import type { ModelPreset } from "../../../config/modelPresets.js";
import type { ToolDefinition } from "../../../types/index.js";
import {
  startRequest,
  startRound,
  endRound,
  classifyRoundError,
} from "../../telemetryCollector.js";
import type { RoundTelemetry } from "../../telemetryCollector.js";
import type { SamplingParams } from "../orchestrationPrep.js";
import {
  getStreamConfig,
  createRoundAbortController,
  attemptLLMRequest,
} from "../fallbackRouter.js";
import { executeRound } from "../round/executeRound.js";
import { emitChatEvent } from "../sseEmitter.js";
import type { RoundContext } from "../round/types.js";
import { RoundStateStore } from "../round/roundState.js";
import { MAX_ROUNDS } from "../shared/orchestratorConstants.js";

// `MAX_ROUNDS` is now only the *default*. The orchestrator resolves an
// `effectiveMaxRounds` per-request (Phase B of the multi-step finish-rate
// roadmap) and threads it through `RoundLoopDeps.effectiveMaxRounds`.
// `MAX_ROUNDS` is kept as the fallback when callers omit the override.
import { RetryBudget } from "../shared/retryBudget.js";
import { compressAndTrimContext } from "./compressAndTrimContext.js";
import { handlePostRoundOutcome } from "./postRoundOutcome.js";
import { getProgress, formatProgressBlock } from "../progressStore.js";
import { getStalledRoundLogger } from "../diagnostics/stalledRoundLog.js";

/**
 * Splice the latest `update_progress` block into the system prompt for this
 * round. Phase F3 of the multi-step finish-rate roadmap. We strip any
 * previous progress block (idempotent) before inserting the new one so the
 * prompt doesn't accumulate stale entries.
 */
// Matches a previously-injected progress block PLUS the blank line that
// precedes it. The look-ahead requires the next section to start on its own
// blank line so re-injecting the fresh block (also prefixed with "\n\n")
// leaves the same shape — strip is a true inverse of inject.
const PROGRESS_MARKER_RE = /\n\n## Current Progress \(you wrote this earlier in this turn\)[\s\S]*?(?=\n\n## |\n*$)/;

function injectProgressBlock(messages: ReadonlyArray<{ role: string; content: unknown }>, conversationId: string): typeof messages {
  if (messages.length === 0) return messages;
  const head = messages[0];
  if (head.role !== "system" || typeof head.content !== "string") return messages;
  const entry = getProgress(conversationId);
  const block = formatProgressBlock(entry);
  // Strip any pre-existing block so we don't double-inject across rounds.
  const stripped = head.content.replace(PROGRESS_MARKER_RE, "");
  const nextContent = block ? `${stripped}\n\n${block}` : stripped;
  if (nextContent === head.content) return messages;
  const cloned = messages.slice();
  cloned[0] = { ...head, content: nextContent };
  return cloned;
}

/** Why the round loop terminated. */
export type LoopOutcome =
  | { kind: "finalized" }   // post-round decided to finalize
  | { kind: "errored" }     // attemptLLMRequest failed (already SSE'd) — caller should endRequest and bail
  | { kind: "aborted" }     // client disconnected mid-stream — skip finalization
  | { kind: "max_rounds" }; // for-loop exhausted MAX_ROUNDS

export interface RoundLoopDeps {
  // Per-loop mutable state owned by orchestrator
  roundState: RoundStateStore;
  retryBudget: RetryBudget;
  reqTelemetry: ReturnType<typeof startRequest>;
  /** Mutated in place; caller reads it after the loop returns. */
  accumulatedUsage: { prompt_tokens: number; completion_tokens: number; total_tokens: number };

  // Request inputs
  tools: ToolDefinition[];
  nativeTools: boolean;
  samplingParams: SamplingParams;
  model?: string;
  remoteConfig: { baseUrl: string; authHeader: string; modelId: string } | undefined;
  preset: ModelPreset | null;
  planMode?: boolean;
  uploadedImagePath?: string;
  userMessage: string;

  // Session context
  cwd: string;
  sessionState?: string;
  repomap?: string;
  sshContext?: string;
  terminalContext?: string;
  memoryContext?: string;

  // Meta
  conversationId: string;
  logTag: string;
  writeSSE: (data: string) => Promise<void>;

  // Misc
  softBudget: number;
  isLocalRequest: boolean;
  /** Effective per-request rounds budget (resolved by `resolveMaxRounds` from
   *  the optional `maxRounds` request param, defaulting to `MAX_ROUNDS`). */
  effectiveMaxRounds?: number;
  /** Request-scoped abort signal — fires when the SSE client disconnects.
   *  Forwarded into each round's AbortController so in-flight LLM fetches
   *  are cancelled within an event tick. */
  clientAbortSignal?: AbortSignal;
}

/**
 * Wrap a per-round body with telemetry start/end, guaranteeing that
 * `endRound` runs even if the body throws. The body returns the value to
 * propagate plus the finish reason and usage to record on `endRound`.
 */
async function withRoundTelemetry<T>(
  reqTelemetry: ReturnType<typeof startRequest>,
  roundNumber: number,
  conversationId: string,
  body: (rt: RoundTelemetry) => Promise<{
    value: T;
    finishReason: string;
    usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null;
  }>,
): Promise<T> {
  const rt = startRound(reqTelemetry, roundNumber);
  const finalise = (): void => {
    // Phase E2, 2026-05-13: anything that stalled or hit the watchdog
    // gets its own NDJSON line + diagnostics event.
    try {
      const sink = getStalledRoundLogger();
      if (sink.shouldRecord(rt)) {
        sink.record(rt, {
          convId: conversationId,
          requestId: reqTelemetry.requestId,
          presetId: reqTelemetry.presetId,
          remote: reqTelemetry.remote,
        });
      }
    } catch {
      // diagnostics sink must never break the chat loop
    }
  };
  try {
    const outcome = await body(rt);
    endRound(rt, outcome.usage, outcome.finishReason);
    finalise();
    return outcome.value;
  } catch (err) {
    // Phase A3, 2026-05-13: classify rather than collapsing every
    // mid-stream exception to "error". Lets post-hoc dumps tell a
    // stall apart from a parser death or a client disconnect.
    endRound(rt, null, classifyRoundError(err));
    finalise();
    throw err;
  }
}

/**
 * Run the per-round loop. The caller owns request-level setup, the initial
 * `tools` SSE event, request telemetry start/end, `markRequestStart/End`, the
 * outer error handler, and final stream emission via `finalizeStream`.
 *
 * On a `LoopOutcome` of `errored`, the caller should NOT call `finalizeStream`
 * — the error has already been written to the client and the round ended.
 * On `finalized` or `max_rounds`, the caller should call `finalizeStream`.
 */
export async function runRoundLoop(deps: RoundLoopDeps): Promise<LoopOutcome> {
  const {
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
  } = deps;

  const roundCap = effectiveMaxRounds ?? MAX_ROUNDS;

  let isFollowUpRound = false;
  let currentMessages = roundState.getMessages();

  for (let roundNumber = 1; roundNumber <= roundCap; roundNumber++) {
    if (roundState.isStreamClosed()) return { kind: "aborted" };

    // Per-round wall-clock anchor. Captured here (before context compression
    // + LLM request) so the `ms` field reported in `round_usage` reflects the
    // operator-visible turn latency, not just generation time.
    const roundStartMs = Date.now();

    roundState.setRoundNumber(roundNumber);
    roundState.setMessages(currentMessages);
    roundState.setFollowUpRound(isFollowUpRound);
    // Phase D2: open a new bucket for read-loop pressure tracking. Buckets
    // are pruned to the last 4 rounds inside the store.
    roundState.startReadRoundBucket();

    type RoundBodyValue =
      | { kind: "early_errored" }
      | {
          kind: "executed";
          result: Awaited<ReturnType<typeof executeRound>>;
          streamConfig: ReturnType<typeof getStreamConfig>;
        };

    const bodyValue = await withRoundTelemetry<RoundBodyValue>(
      reqTelemetry,
      roundNumber,
      conversationId,
      async (currentRound) => {
        // --- Stream configuration for this round ---
        const streamConfig = getStreamConfig(remoteConfig, isFollowUpRound);

        // --- Layers 1+2+3: progressive context compression & smart trim ---
        const compressed = await compressAndTrimContext({
          messages: currentMessages,
          roundStartIndex: currentMessages.length,
          isLocalRequest,
          softBudget,
          preset,
          effectiveMaxTokens: streamConfig.effectiveMaxTokens,
          userMessage,
          roundNumber,
          reqTelemetry,
          conversationId,
        });
        currentMessages = compressed.messages;

        // On follow-up rounds, prune tools to only those already used + core
        // to reduce prompt overhead for the 9B model.
        const roundTools = isFollowUpRound && roundState.getUsedToolNames().size > 0
          ? tools.filter((t) => ALWAYS_ON_TOOL_NAMES.has(t.name) || roundState.hasUsedToolName(t.name))
          : tools;

        const disableThinking = !!(isFollowUpRound && !remoteConfig);

        // --- AbortController for this round ---
        const { controller: roundAbortCtrl, clearTimer: clearRoundTimer, resetTimer: resetRoundTimer } =
          createRoundAbortController(streamConfig.roundTimeoutMs, clientAbortSignal);

        // --- Phase F3: refresh the per-round progress block in messages[0]
        //     so the model sees its own latest update_progress note without
        //     scrolling back through tool results.
        currentMessages = injectProgressBlock(currentMessages, conversationId) as typeof currentMessages;

        // --- Attempt LLM request (with fallback/retry) ---
        const llmResult = await attemptLLMRequest(
          {
            messages: currentMessages,
            tools: roundTools,
            nativeTools,
            samplingParams,
            model,
            remoteConfig,
            isFollowUpRound,
            disableThinking,
            signal: roundAbortCtrl.signal,
            presetMaxTokens: preset?.maxTokens,
            thinkingBudget: preset?.thinkingBudget,
          },
          {
            cwd,
            tools,
            sessionState,
            repomap,
            sshContext,
            terminalContext,
            model,
            memoryContext,
            userMessage,
            uploadedImagePath,
            planMode,
            systemPromptExtra: preset?.systemPromptExtra,
          },
          writeSSE,
          logTag,
          conversationId,
        );

        if (!llmResult.ok) {
          clearRoundTimer();
          return { value: { kind: "early_errored" }, finishReason: "error", usage: null };
        }

        // --- Execute the streaming round ---
        // Update roundState messages in case fallback modified messages[0]
        roundState.setMessages(currentMessages);

        const roundContext: RoundContext = {
          conversationId,
          logTag,
          uploadedImagePath,
          isLocalRequest,
          isRemote: !!remoteConfig,
          stallTimeoutMs: streamConfig.stallTimeoutMs,
          stallWarnSoftMs: streamConfig.stallWarnSoftMs,
          stallWarnHardMs: streamConfig.stallWarnHardMs,
          resetRoundTimer,
          thinkInTemplate: preset?.thinkInTemplate,
        };

        let result: Awaited<ReturnType<typeof executeRound>>;
        try {
          result = await executeRound(
            llmResult.response,
            roundState,
            roundContext,
            roundAbortCtrl,
            reqTelemetry,
            currentRound,
            writeSSE,
          );
        } catch (readErr) {
          // Stream error that was NOT handled by executeRound (unknown category)
          clearRoundTimer();
          throw readErr;
        }
        clearRoundTimer();

        // Sync mutable state back from roundState
        currentMessages = roundState.getMessages();

        // Merge usage into caller's accumulator
        const roundUsage = result.roundUsage;
        if (roundUsage) {
          accumulatedUsage.prompt_tokens += roundUsage.prompt_tokens;
          accumulatedUsage.completion_tokens += roundUsage.completion_tokens;
          accumulatedUsage.total_tokens += roundUsage.total_tokens;

          // Per-round telemetry for the 3D context-tree sidebar. Best-effort:
          // a closed stream short-circuits writeSSE silently.
          await emitChatEvent(writeSSE, {
            type: "round_usage",
            round: roundNumber,
            promptTokens: roundUsage.prompt_tokens,
            completionTokens: roundUsage.completion_tokens,
            ms: Date.now() - roundStartMs,
          });
        }

        return {
          value: { kind: "executed", result, streamConfig },
          finishReason: result.finishReason,
          usage: roundUsage,
        };
      },
    );

    if (bodyValue.kind === "early_errored") {
      return { kind: "errored" };
    }

    const { result, streamConfig } = bodyValue;

    // --- Post-round outcome analysis ---
    const outcome = await handlePostRoundOutcome({
      result,
      roundUsage: result.roundUsage,
      effectiveMaxTokens: streamConfig.effectiveMaxTokens,
      currentMessages,
      roundState,
      isFollowUpRound,
      isLocalRequest,
      remoteConfig,
      maxRoundsRemaining: roundCap - roundNumber,
      retryBudget,
      roundNumber,
      conversationId,
      logTag,
      writeSSE,
    });

    if (outcome.action.action === "return") {
      return { kind: "errored" };
    }
    if (outcome.action.action === "finalize") {
      return { kind: "finalized" };
    }
    // action === "continue" — update messages and loop
    currentMessages = outcome.action.messages;
    roundState.setMessages(currentMessages);
    isFollowUpRound = true;
  }

  return { kind: "max_rounds" };
}
