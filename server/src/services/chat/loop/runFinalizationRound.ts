/**
 * loop/runFinalizationRound.ts
 *
 * Forced finalization (Phase A1, 2026-05-11):
 *
 * When the round loop exits with `kind: "max_rounds"` the model has burned
 * its full tool-call budget without emitting a final answer (assistant
 * `content: ""`). Before `finalizeStream` emits the silent `[DONE]`, this
 * helper runs ONE extra LLM round with:
 *
 *   - the existing conversation history (system prompt + collected tool
 *     results) PLUS a single user-role "[System] ..." nudge instructing the
 *     model to synthesize its final answer
 *   - `tools: []` (native mode → `body.tools` is dropped; XML mode → the
 *     `<tools>` block is stripped from messages[0])
 *   - the same sampling, preset, and budget settings
 *
 * Streaming output is forwarded straight to the client SSE stream and
 * appended to `roundState`, so the subsequent `finalizeStream` call sees it
 * inside `finalAssistantContent` for memory extraction.
 *
 * Tool-call attempts during synthesis are deliberately IGNORED: the helper
 * does not invoke `executeRound` (which would route tool calls through the
 * approval / execution pipeline). If the model attempts a tool call anyway,
 * we log a warning, drop the call, and treat the round as ended.
 */

import { createLogger } from "../../../utils/logger.js";
import { getErrorMessage } from "../../../utils/errorMessage.js";
import {
  StreamInterceptor,
  SSELineBuffer,
} from "../streamInterceptor.js";
import { emitChatEvent } from "../sseEmitter.js";
import { attemptLLMRequest, getStreamConfig, createRoundAbortController } from "../fallbackRouter.js";
import { MAX_ROUNDS, SYNTHESIS_MAX_TOKENS } from "../shared/orchestratorConstants.js";
import {
  MAX_ROUNDS_SYNTHESIS_NUDGE,
  MAX_ROUNDS_SYNTHESIS_PLAN_ADDENDUM,
} from "../shared/orchestratorMessages.js";
import type { ChatMessage } from "../../../types/index.js";
import type { RoundLoopDeps } from "./runRoundLoop.js";

const log = createLogger("orchestrator");

/** Outcome of the forced finalization round. Surfaced to telemetry. */
export interface FinalizationOutcome {
  /** True when the LLM request was attempted (transport returned `ok`). */
  attempted: boolean;
  /** Wall-clock duration of the synthesis round in ms. */
  durationMs: number;
  /** Content chars appended to roundState during synthesis. */
  contentLength: number;
  /** Whether the synthesis stream errored out. */
  errored: boolean;
  /** Error string if the synthesis round failed. */
  errorMessage?: string;
}

// Matches the `# Tools\n...` block emitted by buildSystemPrompt in XML mode.
// Captures from the `# Tools` heading through the closing `</IMPORTANT>` block
// (followed by the TOOL_GUIDELINES section, which begins with two newlines).
// Deliberately non-greedy on the body to avoid eating later sections.
const XML_TOOL_BLOCK_RE = /\n\n# Tools\n\nYou have access to the following functions:\n\n<tools>[\s\S]*?<\/IMPORTANT>\n/;

/** Strip the XML `<tools>` block from a system prompt; no-op if not present. */
export function stripXmlToolsBlock(systemPrompt: string): string {
  return systemPrompt.replace(XML_TOOL_BLOCK_RE, "\n");
}

/** Build the synthesis nudge with optional plan-mode addendum. */
export function buildSynthesisNudge(planMode: boolean): string {
  return planMode
    ? MAX_ROUNDS_SYNTHESIS_NUDGE + MAX_ROUNDS_SYNTHESIS_PLAN_ADDENDUM
    : MAX_ROUNDS_SYNTHESIS_NUDGE;
}

/**
 * Run a single zero-tools synthesis round after a `max_rounds` outcome.
 *
 * Caller (chatOrchestrator) MUST invoke `finalizeStream` after this returns —
 * regardless of outcome — to emit the terminal SSE frame.
 */
export async function runFinalizationRound(deps: RoundLoopDeps): Promise<FinalizationOutcome> {
  const startMs = Date.now();
  const {
    roundState,
    accumulatedUsage,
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
  } = deps;

  // --- Build synthesis-ready messages ---
  const baseMessages = roundState.getMessages();
  const synthesisMessages: ChatMessage[] = baseMessages.map((m, i) => {
    if (i === 0 && !nativeTools && typeof m.content === "string") {
      // XML mode: strip the `<tools>` block from the original system prompt.
      const stripped = stripXmlToolsBlock(m.content);
      if (stripped !== m.content) {
        return { ...m, content: stripped };
      }
    }
    return m;
  });
  synthesisMessages.push({ role: "user", content: buildSynthesisNudge(!!planMode) });

  // --- Stream + abort configuration. Use a non-follow-up config so the
  // model gets the full completion budget; the nudge prompt forbids tools
  // and our request below carries `tools: []` regardless of mode. ---
  // Synthesis has no long-running tools to heartbeat against, so the initial
  // roundTimeout is sufficient — resetTimer from createRoundAbortController
  // is intentionally discarded.
  const streamConfig = getStreamConfig(remoteConfig, /* isFollowUpRound */ false);
  const { controller: roundAbortCtrl, clearTimer } =
    createRoundAbortController(streamConfig.roundTimeoutMs, deps.clientAbortSignal);

  // --- Fire the LLM request with tools: [] ---
  const llmResult = await attemptLLMRequest(
    {
      messages: synthesisMessages,
      tools: [],
      nativeTools,
      samplingParams,
      model,
      remoteConfig,
      isFollowUpRound: false,
      disableThinking: !remoteConfig, // local: avoid burning the budget on think tokens
      signal: roundAbortCtrl.signal,
      presetMaxTokens: preset?.maxTokens ?? SYNTHESIS_MAX_TOKENS,
    },
    {
      cwd,
      tools: [],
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
    clearTimer();
    const outcome: FinalizationOutcome = {
      attempted: false,
      durationMs: Date.now() - startMs,
      contentLength: 0,
      errored: true,
      errorMessage: "transport_failed",
    };
    log.warn(`${logTag} Forced finalization: transport failed`, conversationId);
    return outcome;
  }

  // --- Consume the stream — content-only. Tool calls are dropped. ---
  const interceptor = new StreamInterceptor(preset?.thinkInTemplate);
  const sseBuffer = new SSELineBuffer();
  const startContentLength = roundState.getFinalAssistantContent().length;
  let droppedToolCallCount = 0;
  let usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null = null;
  let errored = false;
  let errorMessage: string | undefined;

  // Synthesis round is round MAX_ROUNDS+1 — tracked only for log lines.
  const synthesisRoundLabel = `${MAX_ROUNDS + 1}/synthesis`;

  try {
    const body = llmResult.response.body;
    if (!body) {
      throw new Error("LLM response missing body");
    }
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let streamEnded = false;
    try {
      while (!streamEnded) {
        const { done, value } = await reader.read();
        const dataItems = done
          ? sseBuffer.flush()
          : sseBuffer.feed(decoder.decode(value, { stream: true }));
        for (const dataStr of dataItems) {
          if (roundState.isStreamClosed()) {
            roundAbortCtrl.abort(new Error("Client disconnected"));
            streamEnded = true;
            break;
          }
          const result = interceptor.processChunk(dataStr);
          if (result.contentDelta) {
            roundState.appendContent(result.contentDelta);
            await emitChatEvent(writeSSE, { type: "content", content: result.contentDelta });
          }
          if (result.thinkingDelta) {
            roundState.appendThinking(result.thinkingDelta);
            await emitChatEvent(writeSSE, { type: "thinking", content: result.thinkingDelta });
          }
          if (result.usage) usage = result.usage;
          if (result.isToolCallComplete && result.toolCallDeltas) {
            droppedToolCallCount += result.toolCallDeltas.length;
            streamEnded = true;
            break;
          }
          if (result.isDone) {
            streamEnded = true;
            break;
          }
        }
        if (done) break;
      }
    } finally {
      reader.releaseLock();
    }
  } catch (err) {
    errored = true;
    errorMessage = getErrorMessage(err);
    roundAbortCtrl.abort(err);
    log.warn(`${logTag} Forced finalization stream error (${synthesisRoundLabel}): ${errorMessage}`, conversationId);
  } finally {
    clearTimer();
  }

  // Merge the synthesis usage into request-level accumulator so the `usage`
  // SSE event reflects the extra round's tokens.
  if (usage) {
    accumulatedUsage.prompt_tokens += usage.prompt_tokens;
    accumulatedUsage.completion_tokens += usage.completion_tokens;
    accumulatedUsage.total_tokens += usage.total_tokens;
  }

  const contentLength = roundState.getFinalAssistantContent().length - startContentLength;

  if (droppedToolCallCount > 0) {
    log.warn(
      `${logTag} Forced finalization dropped ${droppedToolCallCount} attempted tool call(s); content len=${contentLength}`,
      conversationId,
    );
  }

  // Telemetry is recorded by the caller via recordMaxRoundsHit() using the
  // returned outcome — this helper doesn't touch RequestTelemetry directly.

  return {
    attempted: true,
    durationMs: Date.now() - startMs,
    contentLength,
    errored,
    errorMessage,
  };
}
