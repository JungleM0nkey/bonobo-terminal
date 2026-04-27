/**
 * roundLoop.ts
 *
 * Per-round streaming + tool-calling loop body extracted from
 * `chatOrchestrator.ts`. The orchestrator owns request setup, request-level
 * telemetry, and final stream emission; this module owns the actual round
 * iteration, including:
 *
 *   - Layers 1+2+3 progressive context compression (`compressAndTrimContext`)
 *   - per-round LLM request via `attemptLLMRequest`
 *   - per-round stream execution via `executeRound`
 *   - per-round telemetry (start/end Round)
 *   - post-round decision dispatch (`handlePostRoundOutcome`)
 *   - mutation of the caller's `accumulatedUsage` accumulator
 *
 * `runRoundLoop` returns a `LoopOutcome` describing why the loop ended.
 */

import { ALWAYS_ON_TOOL_NAMES } from "../tools/toolRouter.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";
import {
  trimMessages,
  smartTrimMessages,
  estimateMessagesTokens,
  computePromptBudget,
} from "./contextManager.js";
import { llamaManager } from "../llama/index.js";
import { setCompactionMode } from "./compactionFlag.js";
import type { ModelPreset } from "../../config/modelPresets.js";
import type { ChatMessage, ToolDefinition } from "../../types/index.js";
import {
  startRequest,
  startRound,
  endRound,
  recordTrim,
} from "../telemetryCollector.js";
import type { RoundTelemetry } from "../telemetryCollector.js";
import { ageToolResults } from "./toolResultAger.js";
import { compactIfNeeded } from "./conversationCompactor.js";
import type { SamplingParams } from "./orchestrationPrep.js";
import {
  getStreamConfig,
  createRoundAbortController,
  attemptLLMRequest,
} from "./fallbackRouter.js";
import { executeRound } from "./roundExecutor.js";
import type { RoundContext } from "./roundExecutor.js";
import { RoundStateStore } from "./roundExecutor.js";
import {
  MAX_ROUNDS,
  DEFAULT_CONTEXT_SIZE,
} from "./orchestratorConstants.js";
import { RetryBudget } from "./retryBudget.js";
import type { PostRoundContext, PostRoundDecision } from "./postRound/types.js";
import { emitTruncationBannerIfNeeded } from "./postRound/truncationBannerEmitter.js";
import { decideTruncationContinue } from "./postRound/decideTruncationContinue.js";
import { observeInlineDump } from "./postRound/inlineDumpObserver.js";
import { decideAbandonedIntentNudge } from "./postRound/decideAbandonedIntentNudge.js";
import { decideEmptyFollowupNudge } from "./postRound/decideEmptyFollowupNudge.js";
import { decideThinkingRescue } from "./postRound/decideThinkingRescue.js";
import { decideFinalizeOrContinue } from "./postRound/decideFinalizeOrContinue.js";

const log = createLogger("orchestrator");

// ---------------------------------------------------------------------------
// compressAndTrimContext — Layers 1+2+3 progressive context compression
// ---------------------------------------------------------------------------

interface CompressAndTrimParams {
  messages: ChatMessage[];
  roundStartIndex: number;
  isLocalRequest: boolean;
  softBudget: number;
  preset: ModelPreset | null;
  effectiveMaxTokens: number;
  userMessage: string;
  roundNumber: number;
  reqTelemetry: ReturnType<typeof startRequest>;
  conversationId: string;
}

interface CompressAndTrimResult {
  messages: ChatMessage[];
  toolResultsAged: number;
  compactionFired: boolean;
}

/**
 * Wrap one compression layer with consistent logging-and-recovery semantics.
 * If the layer throws, log a warning and return `fallback` so subsequent
 * layers can still run.
 */
async function runLayer<T>(
  name: string,
  fn: () => Promise<T>,
  fallback: T,
  conversationId: string,
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    log.warn(`${name} failed, proceeding with fallback: ${getErrorMessage(err)}`, conversationId);
    return fallback;
  }
}

/**
 * Run the three-layer progressive compression pipeline before each LLM round:
 *   Layer 1 — ageToolResults: compress stale tool outputs via Granite 350M
 *   Layer 2 — compactIfNeeded: rolling summary when over soft budget
 *   Layer 3 — smartTrimMessages: embedding-based relevance trim (fallback: oldest-first)
 */
async function compressAndTrimContext(params: CompressAndTrimParams): Promise<CompressAndTrimResult> {
  const {
    roundStartIndex,
    isLocalRequest,
    softBudget,
    preset,
    effectiveMaxTokens,
    userMessage,
    roundNumber,
    reqTelemetry,
    conversationId,
  } = params;
  let messages = params.messages;
  let toolResultsAged = 0;
  let compactionFired = false;

  if (isLocalRequest) {
    setCompactionMode(true);
    try {
      // --- Layer 1: ageToolResults ---
      const compressedBefore = messages.filter(m =>
        m.role === "tool" && typeof m.content === "string" && m.content.startsWith("[Compressed]")
      ).length;
      const layer1 = await runLayer(
        "ageToolResults (Layer 1)",
        async () => {
          const aged = await ageToolResults(messages, roundStartIndex);
          const after = aged.filter(m =>
            m.role === "tool" && typeof m.content === "string" && m.content.startsWith("[Compressed]")
          ).length;
          return { messages: aged, count: after - compressedBefore };
        },
        { messages, count: 0 },
        conversationId,
      );
      messages = layer1.messages;
      toolResultsAged = layer1.count;

      // --- Layer 2: compactIfNeeded (rolling summary) ---
      if (softBudget > 0) {
        const layer2 = await runLayer(
          "compactIfNeeded (Layer 2)",
          async () => {
            const before = messages;
            const after = await compactIfNeeded(messages, softBudget);
            return { messages: after, fired: after !== before };
          },
          { messages, fired: false },
          conversationId,
        );
        messages = layer2.messages;
        compactionFired = layer2.fired;
      }
    } finally {
      setCompactionMode(false);
      llamaManager.markChunkReceived();
    }
  }

  // --- Single funnel for token-budget computation ---
  const budget = computePromptBudget(
    preset?.contextSize ?? DEFAULT_CONTEXT_SIZE,
    effectiveMaxTokens,
  );
  const tokensBefore = estimateMessagesTokens(messages);
  const msgCountBefore = messages.length;

  // --- Layer 3: smartTrimMessages (fallback: basic trimMessages) ---
  const layer3 = await runLayer<{ messages: ChatMessage[]; method: "smart" | "basic" }>(
    "smartTrimMessages (Layer 3)",
    async () => ({
      messages: await smartTrimMessages(messages, budget, userMessage),
      method: "smart",
    }),
    { messages: trimMessages(messages, budget), method: "basic" },
    conversationId,
  );
  messages = layer3.messages;
  const tokensAfter = estimateMessagesTokens(messages);
  const msgCountAfter = messages.length;

  // --- Telemetry: record unconditionally on round 1 with explicit method ---
  if (roundNumber === 1) {
    const method: "smart" | "basic" | "none" =
      layer3.method === "basic"
        ? "basic"
        : tokensBefore > budget
          ? "smart"
          : "none";
    recordTrim(reqTelemetry, {
      method,
      tokensBefore,
      tokensAfter,
      budget,
      messagesTotal: msgCountBefore,
      messagesKept: msgCountAfter,
      messagesDropped: msgCountBefore - msgCountAfter,
      summarizationUsed: false,
      toolResultsAged,
      compactionFired,
    });
  }

  return { messages, toolResultsAged, compactionFired };
}

// ---------------------------------------------------------------------------
// handlePostRoundOutcome — analyse round result and decide next action
// ---------------------------------------------------------------------------

type PostRoundAction =
  | { action: "return" }
  | { action: "continue"; messages: ChatMessage[] }
  | { action: "finalize" };

interface PostRoundOutcomeParams {
  result: Awaited<ReturnType<typeof executeRound>>;
  roundUsage: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null;
  effectiveMaxTokens: number;
  currentMessages: ChatMessage[];
  roundState: RoundStateStore;
  isFollowUpRound: boolean;
  isLocalRequest: boolean;
  remoteConfig: { baseUrl: string; authHeader: string; modelId: string } | undefined;
  maxRoundsRemaining: number;
  retryBudget: RetryBudget;
  roundNumber: number;
  conversationId: string;
  logTag: string;
  writeSSE: (data: string) => Promise<void>;
}

interface PostRoundOutcomeResult {
  action: PostRoundAction;
}

async function handlePostRoundOutcome(params: PostRoundOutcomeParams): Promise<PostRoundOutcomeResult> {
  const ctx: PostRoundContext = {
    result: params.result,
    roundUsage: params.roundUsage,
    effectiveMaxTokens: params.effectiveMaxTokens,
    currentMessages: params.currentMessages,
    roundState: params.roundState,
    isFollowUpRound: params.isFollowUpRound,
    isLocalRequest: params.isLocalRequest,
    remoteConfig: params.remoteConfig,
    maxRoundsRemaining: params.maxRoundsRemaining,
    roundNumber: params.roundNumber,
    conversationId: params.conversationId,
    logTag: params.logTag,
    writeSSE: params.writeSSE,
    retryBudget: params.retryBudget,
  };

  await emitTruncationBannerIfNeeded(ctx);

  const truncation = decideTruncationContinue(ctx);
  if (truncation) return { action: toAction(truncation) };

  if (
    ctx.result.finishReason === "error" ||
    ctx.result.finishReason === "stalled" ||
    ctx.result.finishReason === "timeout"
  ) {
    return { action: { action: "return" } };
  }

  if (!ctx.result.hasToolCalls) {
    observeInlineDump(ctx);
  }

  const abandoned = decideAbandonedIntentNudge(ctx);
  if (abandoned) return { action: toAction(abandoned) };

  const empty = decideEmptyFollowupNudge(ctx);
  if (empty) return { action: toAction(empty) };

  const rescue = await decideThinkingRescue(ctx);
  if (rescue) return { action: toAction(rescue) };

  return { action: toAction(decideFinalizeOrContinue(ctx)) };
}

function toAction(d: PostRoundDecision): PostRoundAction {
  if (d.kind === "return") return { action: "return" };
  if (d.kind === "finalize") return { action: "finalize" };
  return { action: "continue", messages: d.messages };
}

// ---------------------------------------------------------------------------
// runRoundLoop — main extracted loop
// ---------------------------------------------------------------------------

/** Why the round loop terminated. */
export type LoopOutcome =
  | { kind: "finalized" }   // post-round decided to finalize
  | { kind: "errored" }     // attemptLLMRequest failed (already SSE'd) — caller should endRequest and bail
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
}

/**
 * Wrap a per-round body with telemetry start/end, guaranteeing that
 * `endRound` runs even if the body throws. The body returns the value to
 * propagate plus the finish reason and usage to record on `endRound`.
 */
async function withRoundTelemetry<T>(
  reqTelemetry: ReturnType<typeof startRequest>,
  roundNumber: number,
  body: (rt: RoundTelemetry) => Promise<{
    value: T;
    finishReason: string;
    usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null;
  }>,
): Promise<T> {
  const rt = startRound(reqTelemetry, roundNumber);
  try {
    const outcome = await body(rt);
    endRound(rt, outcome.usage, outcome.finishReason);
    return outcome.value;
  } catch (err) {
    endRound(rt, null, "error");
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
  } = deps;

  let isFollowUpRound = false;
  let currentMessages = roundState.getMessages();

  for (let roundNumber = 1; roundNumber <= MAX_ROUNDS; roundNumber++) {
    if (roundState.isStreamClosed()) break;

    roundState.setRoundNumber(roundNumber);
    roundState.setMessages(currentMessages);
    roundState.setFollowUpRound(isFollowUpRound);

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
          createRoundAbortController(streamConfig.roundTimeoutMs);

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
      maxRoundsRemaining: MAX_ROUNDS - roundNumber,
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
