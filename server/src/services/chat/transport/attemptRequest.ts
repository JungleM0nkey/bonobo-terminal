/**
 * attemptRequest.ts
 *
 * Core LLM request dispatcher with multi-path error recovery:
 * 1. Local model liveness pre-check
 * 2. Remote-to-local fallback on rate limit / 5xx
 * 3. Image-strip retry on remote 4xx with image content
 * 4. Auth error (401/403) — report to client
 * 5. Auto-restart retry on local model crash
 * 6. Non-recoverable error reporting
 */

import { streamChatCompletion, LLMError } from "../../llama/index.js";
import { stripImageContent } from "../../../utils/imageResize.js";
import { getErrorMessage } from "../../../utils/errorMessage.js";
import { createLogger } from "../../../utils/logger.js";
import { emitChatEvent } from "../sseEmitter.js";
import { llamaManager } from "../../llama/index.js";
import { isConnectionError } from "../orchestrationPrep.js";
import { getStreamConfig } from "./streamConfig.js";
import { attemptLocalFallback, type LocalFallbackDeps } from "./localFallback.js";
import { attemptAutoRestartRetry } from "./autoRestartRetry.js";
import type { LLMRequestParams, FallbackContext, LLMRequestResult } from "./types.js";

export type AttemptLLMRequestDeps = LocalFallbackDeps;

const log = createLogger("fallback-router");

/** Check if any message contains image_url content parts. */
function hasImageContent(messages: Array<{ content: unknown }>): boolean {
  return messages.some(
    (m) =>
      Array.isArray(m.content) &&
      (m.content as Array<{ type: string }>).some((p) => p.type === "image_url"),
  );
}

/**
 * Attempt to stream from the LLM, handling all fallback and retry strategies.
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
  deps: AttemptLLMRequestDeps = {},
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
    thinkingBudget,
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
      thinkingBudget,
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
        deps,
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
          thinkingBudget,
          baseUrl: remoteConfig.baseUrl,
          authHeader: remoteConfig.authHeader,
          signal,
          ...samplingParams,
        });
        await emitChatEvent(writeSSE, { type: "content", content: "\n\n*[Image could not be sent to this model \u2014 using file path instead]*\n\n" });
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
      await emitChatEvent(writeSSE, {
        type: "auth_error",
        error: errDetail,
        status: err.status,
      });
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
      await emitChatEvent(writeSSE, {
        type: "rate_limit",
        error: rawMsg,
        retryAfter: err.retryAfter,
      });
    } else {
      const userMsg = isConnectionError(err, rawMsg)
        ? `Model unavailable -- the LLM server is not responding. Try switching presets with /model.`
        : rawMsg;
      await emitChatEvent(writeSSE, { type: "error", error: userMsg });
    }
    await writeSSE("[DONE]");
    return { ok: false, errorHandled: true };
  }
}
