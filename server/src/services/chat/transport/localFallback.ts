/**
 * localFallback.ts
 *
 * Remote-to-local fallback strategy when the remote LLM fails.
 */

import { streamChatCompletion, LLMError } from "../../llama/index.js";
import { buildSystemPrompt } from "../../systemPrompt.js";
import { getErrorMessage } from "../../../utils/errorMessage.js";
import { createLogger } from "../../../utils/logger.js";
import { emitChatEvent } from "../sseEmitter.js";
import { llamaManager } from "../../llama/index.js";
import {
  getCliToolContext as defaultGetCliToolContext,
  shouldInjectCliContext as defaultShouldInjectCliContext,
} from "../../tools/cliToolLayer.js";
import { DISCOVERABLE_TOOL_NAMES } from "../../tools/toolRouter.js";
import {
  getActivePreset,
  isConnectionError,
} from "../orchestrationPrep.js";
import type { LLMRequestParams, FallbackContext, LLMRequestResult } from "./types.js";

export interface LocalFallbackDeps {
  getCliToolContext?: typeof defaultGetCliToolContext;
  shouldInjectCliContext?: typeof defaultShouldInjectCliContext;
}

const log = createLogger("fallback-router");

/** Remote failed -- fall back to local model. */
export async function attemptLocalFallback(
  remoteErr: LLMError,
  params: LLMRequestParams,
  fallbackCtx: FallbackContext,
  writeSSE: (data: string) => Promise<void>,
  logTag: string,
  conversationId: string,
  deps: LocalFallbackDeps = {},
): Promise<LLMRequestResult> {
  const { messages, tools, samplingParams, signal, remoteConfig } = params;
  const shouldInject = deps.shouldInjectCliContext ?? defaultShouldInjectCliContext;
  const getCtx = deps.getCliToolContext ?? defaultGetCliToolContext;

  log.warn(
    `${logTag} Remote failed (${remoteErr.status}), falling back to local`,
    conversationId,
  );
  await emitChatEvent(writeSSE, {
    type: "fallback",
    from: remoteConfig!.modelId,
    reason: remoteErr.isRateLimit ? "rate_limit" : `error_${remoteErr.status}`,
    retryAfter: remoteErr.retryAfter,
  });

  const localNativeTools = await llamaManager.supportsNativeTools();
  const fallbackCliContext = shouldInject(fallbackCtx.userMessage)
    ? getCtx(DISCOVERABLE_TOOL_NAMES.size)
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
    await emitChatEvent(writeSSE, { type: "error", error: localMsg });
    await writeSSE("[DONE]");
    return { ok: false, errorHandled: true };
  }
}
