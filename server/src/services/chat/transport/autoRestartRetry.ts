/**
 * autoRestartRetry.ts
 *
 * Auto-restart retry strategy when a connection error occurs during LLM inference
 * and the local model is pending auto-restart.
 */

import { streamChatCompletion } from "../../llama/index.js";
import { getErrorMessage } from "../../../utils/errorMessage.js";
import { createLogger } from "../../../utils/logger.js";
import { emitChatEvent } from "../sseEmitter.js";
import { waitForModelReady, SWAP_WAIT_TIMEOUT_MS } from "../orchestrationPrep.js";
import { getStreamConfig } from "./streamConfig.js";
import type { LLMRequestParams, LLMRequestResult } from "./types.js";

const log = createLogger("fallback-router");

/** Connection error with auto-restart pending -- wait for recovery and retry. */
export async function attemptAutoRestartRetry(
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
    thinkingBudget,
  } = params;

  const config = getStreamConfig(remoteConfig, isFollowUpRound);

  log.info(
    `${logTag} Connection failed but auto-restart pending -- waiting for recovery`,
    conversationId,
  );
  await emitChatEvent(writeSSE, {
    type: "content",
    content:
      "\n\n*Model crashed mid-response -- waiting for auto-restart...*\n\n",
  });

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
        thinkingBudget,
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
      await emitChatEvent(writeSSE, {
        type: "error",
        error: `Model restarted but request still failed: ${retryMsg}`,
      });
      await writeSSE("[DONE]");
      return { ok: false, errorHandled: true };
    }
  } else {
    await emitChatEvent(writeSSE, {
      type: "error",
      error:
        "Model crashed and auto-restart failed. Try restarting from Settings.",
    });
    await writeSSE("[DONE]");
    return { ok: false, errorHandled: true };
  }
}
