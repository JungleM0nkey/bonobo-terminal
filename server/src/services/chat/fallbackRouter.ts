/**
 * fallbackRouter.ts
 *
 * Handles LLM endpoint selection, remote-to-local fallback, auto-restart
 * retry, and per-round timeout/abort management.
 *
 * Extracted from chatOrchestrator.ts to isolate error recovery and
 * fallback routing into a focused, testable module.
 */

import { streamChatCompletion, LLMError } from "../llama/llmService.js";
import { stripImageContent } from "../../utils/imageResize.js";
import { buildSystemPrompt } from "../systemPrompt.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";
import { llamaManager } from "../llama/llamaManager.js";
import { getCliToolContext, shouldInjectCliContext } from "../tools/cliToolLayer.js";
import { DISCOVERABLE_TOOL_NAMES } from "../tools/toolRouter.js";
import {
  getActivePreset,
  isConnectionError,
  waitForModelReady,
  SWAP_WAIT_TIMEOUT_MS,
} from "./orchestrationPrep.js";
import { LIMITS } from "../../config/limits.js";
import type { SamplingParams } from "./orchestrationPrep.js";
import type { ChatMessage, ToolDefinition } from "../../types/index.js";

const log = createLogger("fallback-router");

// ---------------------------------------------------------------------------
// Constants (sourced from LIMITS — env-overridable)
// ---------------------------------------------------------------------------

const MAX_COMPLETION_TOKENS = LIMITS.maxCompletionTokens;
const LOCAL_STALL_TIMEOUT_MS = LIMITS.localStallTimeoutMs;
const REMOTE_STALL_TIMEOUT_MS = LIMITS.remoteStallTimeoutMs;
const LOCAL_ROUND_TIMEOUT_MS = LIMITS.localRoundTimeoutMs;
const REMOTE_ROUND_TIMEOUT_MS = LIMITS.remoteRoundTimeoutMs;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Check if any message contains image_url content parts. */
function hasImageContent(messages: Array<{ content: unknown }>): boolean {
  return messages.some(
    (m) =>
      Array.isArray(m.content) &&
      (m.content as Array<{ type: string }>).some((p) => p.type === "image_url"),
  );
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Configuration for a single streaming round. */
export interface StreamRoundConfig {
  /** Milliseconds before a stalled stream is aborted. */
  stallTimeoutMs: number;
  /** Milliseconds before the entire round is aborted. */
  roundTimeoutMs: number;
  /** Max tokens to request from the LLM. */
  effectiveMaxTokens: number;
}

/** Parameters for initiating a single LLM stream request. */
export interface LLMRequestParams {
  messages: ChatMessage[];
  tools: ToolDefinition[];
  nativeTools: boolean;
  samplingParams: SamplingParams;
  model?: string;
  remoteConfig?: { baseUrl: string; authHeader: string; modelId: string };
  isFollowUpRound: boolean;
  disableThinking: boolean;
  signal: AbortSignal;
  /** Per-preset max completion tokens. Falls back to llmService default (4096) when omitted. */
  presetMaxTokens?: number;
}

/** Parameters for fallback context needed when rebuilding the system prompt. */
export interface FallbackContext {
  cwd: string;
  tools: ToolDefinition[];
  sessionState?: string;
  repomap?: string;
  sshContext?: string;
  terminalContext?: string;
  model?: string;
  memoryContext?: string;
  userMessage: string;
  /** Path to user-uploaded image (for analyze_image hint in system prompt). */
  uploadedImagePath?: string;
  /** Mirror of PreOrchestrationParams.planMode — must survive remote→local fallback. */
  planMode?: boolean;
  /** Preset-provided system prompt extra. Was silently dropped on fallback pre-2026-04-24. */
  systemPromptExtra?: string;
}

/** Result of an LLM request attempt, including fallback. */
export type LLMRequestResult =
  | { ok: true; response: Response }
  | { ok: false; errorHandled: true }; // Error was already reported via SSE

// ---------------------------------------------------------------------------
// Stream configuration
// ---------------------------------------------------------------------------

/** Get timeout configuration for a streaming round. */
export function getStreamConfig(
  remoteConfig: LLMRequestParams["remoteConfig"],
  isFollowUpRound: boolean,
): StreamRoundConfig {
  return {
    stallTimeoutMs: remoteConfig ? REMOTE_STALL_TIMEOUT_MS : LOCAL_STALL_TIMEOUT_MS,
    roundTimeoutMs: remoteConfig ? REMOTE_ROUND_TIMEOUT_MS : LOCAL_ROUND_TIMEOUT_MS,
    effectiveMaxTokens: isFollowUpRound ? 4096 : MAX_COMPLETION_TOKENS,
  };
}

/** Create an AbortController with an automatic round timeout.
 *  `resetTimer()` restarts the countdown — call it when a long-running tool
 *  sends a progress heartbeat to prove it's still alive. */
export function createRoundAbortController(
  roundTimeoutMs: number,
): { controller: AbortController; clearTimer: () => void; resetTimer: () => void } {
  const controller = new AbortController();
  let timer = setTimeout(
    () => controller.abort(new Error("Round timeout")),
    roundTimeoutMs,
  );
  controller.signal.addEventListener("abort", () => clearTimeout(timer), {
    once: true,
  });
  return {
    controller,
    clearTimer: () => clearTimeout(timer),
    resetTimer: () => {
      clearTimeout(timer);
      if (!controller.signal.aborted) {
        timer = setTimeout(
          () => controller.abort(new Error("Round timeout")),
          roundTimeoutMs,
        );
      }
    },
  };
}

// ---------------------------------------------------------------------------
// LLM request with fallback
// ---------------------------------------------------------------------------

/**
 * Attempt to stream from the LLM, handling:
 * 1. Local model liveness pre-check
 * 2. Remote-to-local fallback on rate limit / 5xx
 * 3. Auth error (401/403) — prompt user to update key or switch model
 * 4. Auto-restart retry on local model crash
 * 5. Non-recoverable error reporting
 *
 * Returns the Response on success, or signals that the error was already
 * communicated to the client via SSE (caller should stop the round).
 */
export async function attemptLLMRequest(
  params: LLMRequestParams,
  fallbackCtx: FallbackContext,
  writeSSE: (data: string) => Promise<void>,
  logTag: string,
  conversationId: string,
): Promise<LLMRequestResult> {
  const {
    messages,
    tools,
    nativeTools,
    samplingParams,
    model,
    remoteConfig,
    isFollowUpRound,
    disableThinking,
    signal,
    presetMaxTokens,
  } = params;

  const config = getStreamConfig(remoteConfig, isFollowUpRound);

  // Fast-fail: if the local model process has crashed between rounds, don't
  // send a request to a dead port and hang for 120s.
  if (!remoteConfig && llamaManager.status !== "running") {
    const errMsg = `Model is ${llamaManager.status}${llamaManager.error ? `: ${llamaManager.error}` : ""} -- cannot continue inference`;
    throw new Error(errMsg);
  }

  try {
    const response = await streamChatCompletion({
      messages,
      model: remoteConfig?.modelId ?? model,
      tools,
      nativeToolCalling: nativeTools,
      maxTokens: isFollowUpRound
        ? (remoteConfig ? presetMaxTokens : config.effectiveMaxTokens)
        : presetMaxTokens,
      disableThinking,
      baseUrl: remoteConfig?.baseUrl,
      authHeader: remoteConfig?.authHeader,
      signal,
      ...samplingParams,
    });
    return { ok: true, response };
  } catch (err) {
    // -----------------------------------------------------------------------
    // Path A: Remote failed with rate limit or 5xx -- fall back to local
    // -----------------------------------------------------------------------
    if (
      remoteConfig &&
      err instanceof LLMError &&
      (err.isRateLimit || err.status >= 500) &&
      llamaManager.status === "running"
    ) {
      return attemptLocalFallback(
        err,
        params,
        fallbackCtx,
        writeSSE,
        logTag,
        conversationId,
      );
    }

    // -----------------------------------------------------------------------
    // Path A2: Remote failed with image content -- retry without image
    // -----------------------------------------------------------------------
    if (
      remoteConfig &&
      err instanceof LLMError &&
      err.status >= 400 &&
      err.status !== 401 &&
      err.status !== 403 &&
      hasImageContent(messages)
    ) {
      log.warn(
        `${logTag} Remote API failed (${err.status}) with image content — retrying without image`,
        conversationId,
      );
      const strippedMessages = stripImageContent(messages);
      try {
        const retryResponse = await streamChatCompletion({
          messages: strippedMessages,
          model: remoteConfig.modelId ?? model,
          tools,
          nativeToolCalling: nativeTools,
          maxTokens: isFollowUpRound
            ? (remoteConfig ? presetMaxTokens : getStreamConfig(remoteConfig, isFollowUpRound).effectiveMaxTokens)
            : presetMaxTokens,
          disableThinking,
          baseUrl: remoteConfig.baseUrl,
          authHeader: remoteConfig.authHeader,
          signal,
          ...samplingParams,
        });
        await writeSSE(JSON.stringify({ type: "content", content: "\n\n*[Image could not be sent to this model — using file path instead]*\n\n" }));
        return { ok: true, response: retryResponse };
      } catch (retryErr) {
        log.warn(`${logTag} Retry without image also failed: ${getErrorMessage(retryErr)}`, conversationId);
        // Fall through to other error paths
      }
    }

    // -----------------------------------------------------------------------
    // Path A3: Remote auth error (401/403) -- prompt user to fix key or switch model
    // -----------------------------------------------------------------------
    if (
      remoteConfig &&
      err instanceof LLMError &&
      (err.status === 401 || err.status === 403)
    ) {
      const errDetail = getErrorMessage(err);
      log.warn(
        `${logTag} Remote auth error (${err.status}) — prompting user`,
        conversationId,
      );
      await writeSSE(
        JSON.stringify({
          type: "auth_error",
          error: errDetail,
          status: err.status,
        }),
      );
      await writeSSE("[DONE]");
      return { ok: false, errorHandled: true };
    }

    // -----------------------------------------------------------------------
    // Path B: Connection error + auto-restart pending -- wait and retry
    // -----------------------------------------------------------------------
    const rawMsg = getErrorMessage(err);
    if (isConnectionError(err, rawMsg) && llamaManager.autoRestartPending) {
      return attemptAutoRestartRetry(
        params,
        writeSSE,
        logTag,
        conversationId,
      );
    }

    // -----------------------------------------------------------------------
    // Path C: Non-recoverable error
    // -----------------------------------------------------------------------
    log.error(`${logTag} LLM request failed: ${rawMsg}`, conversationId);
    if (err instanceof LLMError && err.isRateLimit) {
      await writeSSE(
        JSON.stringify({
          type: "rate_limit",
          error: rawMsg,
          retryAfter: err.retryAfter,
        }),
      );
    } else {
      const userMsg = isConnectionError(err, rawMsg)
        ? `Model unavailable -- the LLM server is not responding. Try switching presets with /model.`
        : rawMsg;
      await writeSSE(JSON.stringify({ type: "error", error: userMsg }));
    }
    await writeSSE("[DONE]");
    return { ok: false, errorHandled: true };
  }
}

// ---------------------------------------------------------------------------
// Internal fallback strategies
// ---------------------------------------------------------------------------

/** Remote failed -- fall back to local model. */
async function attemptLocalFallback(
  remoteErr: LLMError,
  params: LLMRequestParams,
  fallbackCtx: FallbackContext,
  writeSSE: (data: string) => Promise<void>,
  logTag: string,
  conversationId: string,
): Promise<LLMRequestResult> {
  const { messages, tools, samplingParams, signal, remoteConfig } = params;

  log.warn(
    `${logTag} Remote failed (${remoteErr.status}), falling back to local`,
    conversationId,
  );
  await writeSSE(
    JSON.stringify({
      type: "fallback",
      from: remoteConfig!.modelId,
      reason: remoteErr.isRateLimit ? "rate_limit" : `error_${remoteErr.status}`,
      retryAfter: remoteErr.retryAfter,
    }),
  );

  const localNativeTools = await llamaManager.supportsNativeTools();
  const fallbackCliContext = shouldInjectCliContext(fallbackCtx.userMessage)
    ? getCliToolContext(DISCOVERABLE_TOOL_NAMES.size)
    : "";
  const fallbackPrompt = buildSystemPrompt({
    cwd: fallbackCtx.cwd,
    tools,
    sessionState: fallbackCtx.sessionState,
    repomap: fallbackCtx.repomap,
    sshContext: fallbackCtx.sshContext,
    terminalContext: fallbackCtx.terminalContext,
    model: fallbackCtx.model,
    nativeToolCalling: localNativeTools,
    memoryContext: fallbackCtx.memoryContext,
    cliToolContext: fallbackCliContext || undefined,
    uploadedImagePath: fallbackCtx.uploadedImagePath,
    planMode: fallbackCtx.planMode,
    systemPromptExtra: fallbackCtx.systemPromptExtra,
  });
  messages[0] = { role: "system", content: fallbackPrompt };

  // Merge local preset sampling defaults under the request params.
  // Remote presets often omit sampling defaults, so without this the local
  // model runs with whatever the frontend sent (which may be empty).
  const localPreset = getActivePreset();
  const localSampling = localPreset ? {
    temperature: localPreset.temperature,
    topP: localPreset.topP,
    topK: localPreset.topK,
    minP: localPreset.minP,
    repeatPenalty: localPreset.repeatPenalty,
    presencePenalty: localPreset.presencePenalty,
  } : {};
  const mergedSampling = { ...localSampling, ...samplingParams };

  try {
    const response = await streamChatCompletion({
      messages,
      model: fallbackCtx.model,
      tools,
      nativeToolCalling: localNativeTools,
      signal,
      ...mergedSampling,
    });
    return { ok: true, response };
  } catch (localErr) {
    const rawLocalMsg = getErrorMessage(localErr);
    log.error(
      `${logTag} Local fallback also failed: ${rawLocalMsg}`,
      conversationId,
    );
    const localMsg = isConnectionError(localErr, rawLocalMsg)
      ? "Local model also unavailable -- the LLM server is not responding."
      : rawLocalMsg;
    await writeSSE(JSON.stringify({ type: "error", error: localMsg }));
    await writeSSE("[DONE]");
    return { ok: false, errorHandled: true };
  }
}

/** Connection error with auto-restart pending -- wait for recovery and retry. */
async function attemptAutoRestartRetry(
  params: LLMRequestParams,
  writeSSE: (data: string) => Promise<void>,
  logTag: string,
  conversationId: string,
): Promise<LLMRequestResult> {
  const {
    messages,
    tools,
    nativeTools,
    samplingParams,
    model,
    remoteConfig,
    isFollowUpRound,
    disableThinking,
    signal,
    presetMaxTokens,
  } = params;

  const config = getStreamConfig(remoteConfig, isFollowUpRound);

  log.info(
    `${logTag} Connection failed but auto-restart pending -- waiting for recovery`,
    conversationId,
  );
  await writeSSE(
    JSON.stringify({
      type: "content",
      content:
        "\n\n*Model crashed mid-response -- waiting for auto-restart...*\n\n",
    }),
  );

  const recovered = await waitForModelReady(SWAP_WAIT_TIMEOUT_MS);
  if (recovered) {
    log.info(
      `${logTag} Model recovered after crash -- retrying request`,
      conversationId,
    );
    try {
      const response = await streamChatCompletion({
        messages,
        model: remoteConfig?.modelId ?? model,
        tools,
        nativeToolCalling: nativeTools,
        maxTokens: isFollowUpRound
          ? (remoteConfig ? presetMaxTokens : config.effectiveMaxTokens)
          : presetMaxTokens,
        disableThinking,
        baseUrl: remoteConfig?.baseUrl,
        authHeader: remoteConfig?.authHeader,
        signal,
        ...samplingParams,
      });
      return { ok: true, response };
    } catch (retryErr) {
      const retryMsg = getErrorMessage(retryErr);
      log.error(
        `${logTag} Retry after auto-restart also failed: ${retryMsg}`,
        conversationId,
      );
      await writeSSE(
        JSON.stringify({
          type: "error",
          error: `Model restarted but request still failed: ${retryMsg}`,
        }),
      );
      await writeSSE("[DONE]");
      return { ok: false, errorHandled: true };
    }
  } else {
    await writeSSE(
      JSON.stringify({
        type: "error",
        error:
          "Model crashed and auto-restart failed. Try restarting from Settings.",
      }),
    );
    await writeSSE("[DONE]");
    return { ok: false, errorHandled: true };
  }
}
