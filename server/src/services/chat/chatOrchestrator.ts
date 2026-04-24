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
import { ALWAYS_ON_TOOL_NAMES } from "../tools/toolRouter.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";
import {
  trimMessages,
  smartTrimMessages,
  estimateMessagesTokens,
  computePromptBudget,
} from "./contextManager.js";
import { llamaManager } from "../llama/llamaManager.js";
import { setCompactionMode } from "./compactionFlag.js";
import type { ModelPreset } from "../../config/modelPresets.js";
import type { ChatMessage, ToolDefinition } from "../../types/index.js";
import {
  startRequest,
  startRound,
  endRound,
  endRequest,
  recordTrim,
} from "../telemetryCollector.js";
import type { RoundTelemetry } from "../telemetryCollector.js";
import { StuckDetector } from "./stuckDetector.js";
import { ageToolResults } from "./toolResultAger.js";
import { compactIfNeeded } from "./conversationCompactor.js";
import {
  finalizeStream,
  type SamplingParams,
} from "./orchestrationPrep.js";

// Extracted modules
import {
  getStreamConfig,
  createRoundAbortController,
  attemptLLMRequest,
} from "./fallbackRouter.js";
import { executeRound } from "./roundExecutor.js";
import type { RoundState, RoundContext } from "./roundExecutor.js";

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
// Helpers
// ---------------------------------------------------------------------------

/** Heuristic: detect if content was cut off mid-code-block or mid-HTML tag. */
function isContentTruncated(content: string): boolean {
  // Unterminated code fence (odd number of ```).
  // Allow up to 3 leading spaces per CommonMark (indented inside list items etc.).
  // Only literal spaces — tabs disqualify a line from being a fence under CommonMark §4.5.
  const fenceCount = (content.match(/^ {0,3}```/gm) || []).length;
  if (fenceCount % 2 !== 0) return true;
  // Cut off mid-HTML tag (scan last 200 chars)
  const tail = content.slice(-200);
  if (/<[a-zA-Z][^>]*$/.test(tail)) return true;
  // Cut off mid-string literal: opening quote (preceded by whitespace/=/[/(/:)
  // with no matching close before end-of-string
  if (/(?:^|[\s=(\[,:])["'][^"']*$/.test(tail.slice(-60))) return true;
  return false;
}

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
 * Run the three-layer progressive compression pipeline before each LLM round:
 *   Layer 1 — ageToolResults: compress stale tool outputs via Granite 350M
 *   Layer 2 — compactIfNeeded: rolling summary when over soft budget
 *   Layer 3 — smartTrimMessages: embedding-based relevance trim (fallback: oldest-first)
 *
 * Returns the (possibly shortened) messages array plus compression metadata.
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

  // --- Layers 1 + 2: progressive compression before trim ---
  if (isLocalRequest) {
    const compressedBefore = messages.filter(m =>
      m.role === "tool" && typeof m.content === "string" && m.content.startsWith("[Compressed]")
    ).length;
    setCompactionMode(true);
    try {
      messages = await ageToolResults(messages, roundStartIndex);
      toolResultsAged = messages.filter(m =>
        m.role === "tool" && typeof m.content === "string" && m.content.startsWith("[Compressed]")
      ).length - compressedBefore;
      if (softBudget > 0) {
        const beforeCompact = messages;
        messages = await compactIfNeeded(messages, softBudget);
        compactionFired = messages !== beforeCompact;
      }
    } catch (compactErr) {
      log.warn(`compaction failed, proceeding without: ${getErrorMessage(compactErr)}`, conversationId);
    } finally {
      setCompactionMode(false);
      // Compaction counts as progress -- prevent stall detector false positives
      // when summarizer timeouts consume 15-30s between rounds.
      llamaManager.markChunkReceived();
    }
  }

  // --- Layer 3: Smart trim ---
  // Embedding-based relevance scoring + optional summarization.
  // Falls back to basic oldest-first trimming if melmbox is unreachable.
  try {
    const budget = computePromptBudget(
      preset?.contextSize ?? 8192,
      effectiveMaxTokens,
    );
    const tokensBefore = estimateMessagesTokens(messages);
    const msgCountBefore = messages.length;
    messages = await smartTrimMessages(messages, budget, userMessage);
    const tokensAfter = estimateMessagesTokens(messages);
    const msgCountAfter = messages.length;

    if (roundNumber === 1) {
      recordTrim(reqTelemetry, {
        method: tokensBefore > budget ? "smart" : "none",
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
  } catch (trimErr) {
    log.warn(
      `smartTrim failed, falling back to basic trimming: ${getErrorMessage(trimErr)}`,
      conversationId,
    );
    const budget = computePromptBudget(preset?.contextSize ?? 8192, effectiveMaxTokens);
    messages = trimMessages(messages, budget);
  }

  return { messages, toolResultsAged, compactionFired };
}

// ---------------------------------------------------------------------------
// handlePostRoundOutcome — analyse round result and decide next action
// ---------------------------------------------------------------------------

/** What the orchestrator should do after a round completes. */
type PostRoundAction =
  | { action: "return" }
  | { action: "continue"; messages: ChatMessage[] }
  | { action: "finalize" };

interface PostRoundOutcomeParams {
  result: Awaited<ReturnType<typeof executeRound>>;
  roundUsage: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null;
  effectiveMaxTokens: number;
  currentMessages: ChatMessage[];
  roundState: RoundState;
  isFollowUpRound: boolean;
  isLocalRequest: boolean;
  remoteConfig: { baseUrl: string; authHeader: string; modelId: string } | undefined;
  maxRoundsRemaining: number;
  nudgeRetried: boolean;
  truncationRetried: boolean;
  roundNumber: number;
  conversationId: string;
  logTag: string;
  writeSSE: (data: string) => Promise<void>;
}

interface PostRoundOutcomeResult {
  action: PostRoundAction;
  nudgeRetried: boolean;
  truncationRetried: boolean;
}

/**
 * Analyse the outcome of a completed round and decide what the orchestrator
 * should do next:
 *   - "return"   → an error/stall/timeout already handled; exit immediately
 *   - "continue" → push nudge messages and loop back for another round
 *   - "finalize" → no more tool calls; finalize the stream and return
 *
 * Also handles: truncation detection, truncation auto-continue, abandoned
 * tool intent nudging, empty response rescue, and thinking-only rescue.
 */
async function handlePostRoundOutcome(params: PostRoundOutcomeParams): Promise<PostRoundOutcomeResult> {
  const {
    result,
    roundUsage,
    effectiveMaxTokens,
    roundState,
    isFollowUpRound,
    isLocalRequest,
    remoteConfig,
    maxRoundsRemaining,
    roundNumber,
    conversationId,
    logTag,
    writeSSE,
  } = params;
  let { currentMessages, nudgeRetried, truncationRetried } = params;

  // Detect output truncation: model hit max_tokens ceiling but reported "stop"
  // instead of "length". The streamInterceptor already handles honest "length"
  // finish reasons — this catches the case where the backend misreports "stop".
  if (
    roundUsage &&
    !result.hasToolCalls &&
    result.finishReason === "stop" &&
    roundUsage.completion_tokens >= effectiveMaxTokens
  ) {
    log.warn(
      `${logTag} Output truncated: completion_tokens (${roundUsage.completion_tokens}) reached max_tokens (${effectiveMaxTokens})`,
      conversationId,
    );
    await writeSSE(JSON.stringify({
      type: "content",
      content: "\n\n---\n*[Output truncated — reached token limit. Send a follow-up message to continue.]*\n",
    }));
  }

  // Auto-continue when content appears truncated mid-code-block
  // (unterminated fences, cut-off HTML tags, etc.) and we have rounds left.
  if (
    !result.hasToolCalls &&
    result.assistantContent &&
    maxRoundsRemaining > 0 &&
    !truncationRetried &&
    result.finishReason === "stop" &&
    isContentTruncated(result.assistantContent)
  ) {
    truncationRetried = true;
    log.warn(
      `${logTag} Content appears truncated mid-code, nudging continuation (round ${roundNumber})`,
      conversationId,
    );
    currentMessages.push(
      { role: "assistant" as const, content: result.assistantContent },
      { role: "user" as const, content: "[System] Your output was cut off mid-code. Continue exactly where you left off — do not repeat what you already wrote." },
    );
    return {
      action: { action: "continue", messages: currentMessages },
      nudgeRetried,
      truncationRetried,
    };
  }

  // If the round ended due to a handled error, telemetry was already reported
  if (result.finishReason === "error" || result.finishReason === "stalled" || result.finishReason === "timeout") {
    return { action: { action: "return" }, nudgeRetried, truncationRetried };
  }

  // No tool calls → either finalize or retry if content is empty
  if (!result.hasToolCalls) {
    // Warn when model dumps large content without using file-writing tools
    const INLINE_DUMP_THRESHOLD = 5000;
    if (
      result.assistantContent &&
      result.assistantContent.length > INLINE_DUMP_THRESHOLD &&
      !roundState.usedToolNames.has("write_file") &&
      !roundState.usedToolNames.has("exec_script")
    ) {
      log.warn(
        `${logTag} Large inline content (${result.assistantContent.length} chars) without write_file — model may be dumping code inline`,
        conversationId,
      );
    }

    // Abandoned tool intent: model said "let me scrape...", "I'll search..." etc.
    // but emitted EOS without generating the tool call XML. Common with smaller
    // local models on XML tool calling. Nudge once to continue.
    const INTENT_TOKEN_CAP = 150;
    const abandonedIntent =
      result.assistantContent &&
      isLocalRequest &&
      roundUsage &&
      roundUsage.completion_tokens < INTENT_TOKEN_CAP &&
      maxRoundsRemaining > 0 &&
      !nudgeRetried &&
      /(?:let me|i'll|i will|i'm going to)\s+(?!know\b|let\b)\w/i.test(
        result.assistantContent.slice(-250),
      );
    if (abandonedIntent) {
      nudgeRetried = true;
      log.warn(
        `${logTag} Abandoned tool intent detected (${roundUsage!.completion_tokens} tokens), nudging continuation`,
        conversationId,
      );
      currentMessages.push(
        { role: "assistant" as const, content: result.assistantContent },
        { role: "user" as const, content: "[System] You stopped mid-task. Continue — execute the tool call you described." },
      );
      return {
        action: { action: "continue", messages: currentMessages },
        nudgeRetried,
        truncationRetried,
      };
    } else if (isFollowUpRound && !result.assistantContent && maxRoundsRemaining > 0 && !nudgeRetried) {
      nudgeRetried = true;
      log.warn(
        `${logTag} Follow-up round produced no content, retrying once`,
        conversationId,
      );
      if (remoteConfig) {
        currentMessages.push({
          role: "user" as const,
          content: "[System] You have tool results available above. Synthesize them into a clear, helpful response for the user. Do not call any more tools.",
        });
      }
      return {
        action: { action: "continue", messages: currentMessages },
        nudgeRetried,
        truncationRetried,
      };
    } else {
      // Guard: if stream ended with zero content, try to rescue from thinking
      if (roundState.totalContentChars === 0) {
        const thinking = roundState.accumulatedThinking?.trim();
        // Rescue substantive thinking text (strip any DSML markup)
        const rescued = thinking && thinking.length > 50
          ? thinking.replace(/<\uff5c[A-Z]+\uff5c[\s\S]*$/g, "").trim()
          : "";
        if (rescued) {
          log.warn(
            `${logTag} Rescuing ${rescued.length} chars from thinking as content (model misrouted output)`,
            conversationId,
          );
          await writeSSE(JSON.stringify({ type: "content", content: rescued }));
          roundState.totalContentChars = rescued.length;
          roundState.finalAssistantContent = rescued;
        } else {
          log.warn(
            `${logTag} Stream ended with zero content chars (model may have only emitted thinking tokens or returned empty)`,
            conversationId,
          );
          await writeSSE(
            JSON.stringify({
              type: "content",
              content:
                "*The model returned an empty response. This can happen when the model spends its entire token budget on reasoning without producing a final answer. Try rephrasing your question or switching to a different model.*",
            }),
          );
        }
      }
      return { action: { action: "finalize" }, nudgeRetried, truncationRetried };
    }
  }

  // Has tool calls → continue to next round
  return {
    action: { action: "continue", messages: currentMessages },
    nudgeRetried,
    truncationRetried,
  };
}

// ---------------------------------------------------------------------------
// Orchestration interface & main function
// ---------------------------------------------------------------------------

/** Everything the orchestrator needs from the route handler. */
export interface ChatOrchestrationParams {
  /** Pre-assembled messages array (system + history + user). */
  messages: ChatMessage[];
  /** Conversation / session identifier. */
  conversationId: string;
  /** The raw user message text (used for tool selection, trimming query, etc.). */
  userMessage: string;
  /** Hono SSE stream's writeSSE helper -- the orchestrator writes all events through this. */
  writeSSE: (data: string) => Promise<void>;
  /** Selected tools for this request. */
  tools: ToolDefinition[];
  /** Resolved model preset (local or remote), or null. */
  preset: ModelPreset | null;
  /** Remote provider config, or undefined for local models. */
  remoteConfig: { baseUrl: string; authHeader: string; modelId: string } | undefined;
  /** Whether native (OpenAI-style) tool calling is enabled. */
  nativeTools: boolean;
  /** Sampling parameters from the request. */
  samplingParams: SamplingParams;
  /** Model identifier override (from request body). */
  model?: string;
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
  /** Log prefix for console messages, e.g. "[chat]" or "[chat/upload]". */
  logTag: string;
  /** Tool selection metadata for telemetry. */
  toolSelectionMeta?: ToolSelectionMeta;
  /** Length of CLI tool context injected into system prompt (0 when gated out). */
  cliToolContextLength?: number;
  /** Path to a user-uploaded image file on disk (from /chat/upload). Tools can use this instead of extracting base64. */
  uploadedImagePath?: string;
  /** Task pattern IDs injected into the system prompt (for telemetry). */
  patternsInjected?: string[];
  /** Plan-First Workflow flag — threaded to FallbackContext for remote→local fallback. */
  planMode?: boolean;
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
  const {
    conversationId,
    userMessage,
    writeSSE: rawWriteSSE,
    tools,
    preset,
    remoteConfig,
    nativeTools,
    samplingParams,
    model,
    cwd,
    sessionState,
    repomap,
    sshContext,
    terminalContext,
    memoryContext,
    logTag,
    toolSelectionMeta,
    cliToolContextLength,
    uploadedImagePath,
    planMode,
  } = params;

  const softBudget = (preset && !preset.remote)
    ? (preset.softContextBudget ?? Math.floor(preset.contextSize / 2))
    : 0;

  let currentMessages = [...params.messages];
  let maxRounds = 10; // prevent infinite loops
  const isLocalRequest = !remoteConfig;
  const accumulatedUsage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  let isFollowUpRound = false; // Track if we're in a post-tool-execution round
  let nudgeRetried = false; // Limit empty-response retry to exactly one attempt
  let truncationRetried = false; // Limit truncation-continuation to one attempt

  // Shared mutable state for the round executor
  const roundState: RoundState = {
    currentMessages,
    streamClosed: false,
    isFollowUpRound: false,
    totalContentChars: 0,
    finalAssistantContent: "",
    accumulatedThinking: "",
    usedToolNames: new Set<string>(),
    stuckDetector: new StuckDetector(),
    roundNumber: 0,
    scrapeFailures: 0,
    scrapeWarningInjected: false,
    failedToolCallKeys: new Set<string>(),
  };

  // --- Telemetry ---
  const reqTelemetry = startRequest(conversationId, {
    presetId: preset?.id ?? "unknown",
    presetLabel: preset?.label ?? "unknown",
    remote: !!remoteConfig,
    nativeToolCalling: nativeTools,
    modelId: remoteConfig?.modelId ?? model ?? "local",
    systemPromptLength: typeof currentMessages[0]?.content === "string" ? currentMessages[0].content.length : 0,
    systemPromptHead: typeof currentMessages[0]?.content === "string" ? currentMessages[0].content.slice(0, 2000) : undefined,
    cliToolContextLength: cliToolContextLength ?? 0,
    toolsSelected: tools.map((t) => t.name),
    toolTriggersFired: toolSelectionMeta?.triggersFired ?? [],
    patternsInjected: params.patternsInjected ?? [],
    mcpToolsCount: toolSelectionMeta?.mcpToolsCount ?? 0,
    discoverableCount: toolSelectionMeta?.discoverableCount ?? 0,
    toolCap: toolSelectionMeta?.toolCap ?? 16,
  });
  let roundNumber = 0;
  let currentRound: RoundTelemetry | null = null;

  const writeSSE = async (data: string) => {
    if (roundState.streamClosed) return;
    try {
      await rawWriteSSE(data);
    } catch (err) {
      log.warn(`${logTag} SSE write failed, closing stream: ${getErrorMessage(err)}`, conversationId);
      roundState.streamClosed = true;
    }
  };

  // Notify frontend which tools are active for this request
  await writeSSE(
    JSON.stringify({
      type: "tools",
      names: tools.map((t) => t.name),
    }),
  );
  if (roundState.streamClosed) return;

  // Track in-flight requests for frozen process detection (local models only)
  if (isLocalRequest) llamaManager.markRequestStart();
  let roundUsage: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null = null;
  try {

  while (maxRounds-- > 0 && !roundState.streamClosed) {
    roundNumber++;
    roundState.roundNumber = roundNumber;
    roundState.currentMessages = currentMessages;
    roundState.isFollowUpRound = isFollowUpRound;
    currentRound = startRound(reqTelemetry, roundNumber);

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
    const roundTools = isFollowUpRound && roundState.usedToolNames.size > 0
      ? tools.filter((t) => ALWAYS_ON_TOOL_NAMES.has(t.name) || roundState.usedToolNames.has(t.name))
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
      // Error was already reported to client via SSE
      clearRoundTimer();
      if (currentRound) endRound(currentRound, null, "error");
      endRequest(reqTelemetry);
      return;
    }

    // --- Execute the streaming round ---
    // Update roundState.currentMessages in case fallback modified messages[0]
    roundState.currentMessages = currentMessages;

    const roundContext: RoundContext = {
      conversationId,
      logTag,
      uploadedImagePath: params.uploadedImagePath,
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
      if (currentRound) endRound(currentRound, roundUsage, "error");
      throw readErr;
    }
    clearRoundTimer();
    roundUsage = result.roundUsage;

    // Sync mutable state back from roundState
    currentMessages = roundState.currentMessages;

    // Merge usage and finalize round telemetry
    if (roundUsage) {
      accumulatedUsage.prompt_tokens += roundUsage.prompt_tokens;
      accumulatedUsage.completion_tokens += roundUsage.completion_tokens;
      accumulatedUsage.total_tokens += roundUsage.total_tokens;
    }
    if (currentRound) endRound(currentRound, roundUsage, result.finishReason);

    // --- Post-round outcome analysis ---
    const outcome = await handlePostRoundOutcome({
      result,
      roundUsage,
      effectiveMaxTokens: streamConfig.effectiveMaxTokens,
      currentMessages,
      roundState,
      isFollowUpRound,
      isLocalRequest,
      remoteConfig,
      maxRoundsRemaining: maxRounds,
      nudgeRetried,
      truncationRetried,
      roundNumber,
      conversationId,
      logTag,
      writeSSE,
    });
    nudgeRetried = outcome.nudgeRetried;
    truncationRetried = outcome.truncationRetried;

    if (outcome.action.action === "return") {
      endRequest(reqTelemetry);
      return;
    }
    if (outcome.action.action === "finalize") {
      await finalizeStream({
        accumulatedUsage,
        totalContentChars: roundState.totalContentChars,
        reqTelemetry,
        writeSSE,
        userMessage,
        finalAssistantContent: roundState.finalAssistantContent,
        conversationId,
      });
      return;
    }
    // action === "continue" — update messages and loop
    currentMessages = outcome.action.messages;
    isFollowUpRound = true;
  }

  // Max rounds exceeded
  await finalizeStream({
    accumulatedUsage,
    totalContentChars: roundState.totalContentChars,
    reqTelemetry,
    writeSSE,
    userMessage,
    finalAssistantContent: roundState.finalAssistantContent,
    conversationId,
  });

  } catch (err) {
    const msg = getErrorMessage(err);
    log.error(`${logTag} Unhandled orchestration error (round ${roundNumber}): ${msg}`, conversationId);
    if (roundState.streamClosed) {
      log.error(`${logTag} Cannot deliver error to client -- stream already closed`, conversationId);
    }
    try {
      await writeSSE(JSON.stringify({ type: "error", error: msg }));
      await writeSSE("[DONE]");
    } catch { /* stream already closed */ }
    // Finalize round telemetry so it doesn't stay as "unknown"
    if (currentRound) endRound(currentRound, roundUsage, "error");
    endRequest(reqTelemetry);
  } finally {
    if (isLocalRequest) llamaManager.markRequestEnd();
  }
}

// prepareOrchestration and related types/interfaces have been extracted to
// orchestrationPrep.ts and are re-exported from the top of this file.
