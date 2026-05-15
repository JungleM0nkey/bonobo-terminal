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
import { getProgress, formatProgressBlock } from "../progressStore.js";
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

/** Auto-manifest of recent tool activity. Phase C1 of
 *  docs/roadmaps/2026-05-11-orchestrator-multi-step-finish-rate.md. */
export interface ToolManifest {
  /** Up to 5 most-recent tool calls (name + truncated arg summary, newest last). */
  recent: Array<{ name: string; summary: string }>;
  successCount: number;
  deniedCount: number;
  errorCount: number;
  /** Optional `update_progress` snapshot — populated by Phase F when wired in. */
  progressNote?: string;
}

const MANIFEST_RECENT_CAP = 5;
const MANIFEST_ARG_SUMMARY_CHARS = 80;

function summarizeArgs(args: Record<string, unknown> | undefined): string {
  if (!args) return "";
  // Pick a single "headline" key when present (path/url/command/query),
  // otherwise stringify and truncate. Keeps the manifest readable for the
  // model without flooding it with full payloads.
  const headlineKeys = ["path", "url", "command", "query", "name", "files"];
  for (const k of headlineKeys) {
    const v = args[k];
    if (typeof v === "string" && v.trim()) {
      return `${k}=${v.length > MANIFEST_ARG_SUMMARY_CHARS ? v.slice(0, MANIFEST_ARG_SUMMARY_CHARS) + "…" : v}`;
    }
    if (Array.isArray(v) && v.length > 0) {
      return `${k}=${v.length} item(s)`;
    }
  }
  try {
    const json = JSON.stringify(args);
    if (json.length <= MANIFEST_ARG_SUMMARY_CHARS) return json;
    return json.slice(0, MANIFEST_ARG_SUMMARY_CHARS) + "…";
  } catch {
    return "[unserialisable args]";
  }
}

function classifyResultStatus(content: string): "success" | "denied" | "error" {
  if (/^The user declined this/.test(content) || /^Tool call denied by user/.test(content)) {
    return "denied";
  }
  if (/^Error executing |^Error: |^Unknown tool: |^Tool call blocked by skill policy/.test(content)) {
    return "error";
  }
  return "success";
}

/**
 * Walk the round-state message history and produce a compact manifest of
 * tool activity. Last 5 calls + status counts.
 */
export function buildToolManifest(messages: ChatMessage[]): ToolManifest {
  const allCalls: Array<{ name: string; summary: string }> = [];
  const callNameById = new Map<string, string>();
  let successCount = 0;
  let deniedCount = 0;
  let errorCount = 0;

  for (const m of messages) {
    if (m.role === "assistant" && Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) {
        // Backend ChatMessage tool_calls hold the inline shape (id/name/arguments)
        // but the OpenAI-style envelope (function.{name, arguments}) is also valid.
        const name = (tc as { name?: string }).name
          ?? (tc as { function?: { name?: string } }).function?.name
          ?? "unknown";
        const rawArgs = (tc as { arguments?: Record<string, unknown> }).arguments;
        const args = typeof rawArgs === "object" && rawArgs ? rawArgs : undefined;
        const id = (tc as { id?: string }).id;
        if (id) callNameById.set(id, name);
        allCalls.push({ name, summary: summarizeArgs(args) });
      }
      continue;
    }
    if (m.role === "tool" && typeof m.content === "string") {
      const status = classifyResultStatus(m.content);
      if (status === "success") successCount++;
      else if (status === "denied") deniedCount++;
      else errorCount++;
    }
  }

  return {
    recent: allCalls.slice(-MANIFEST_RECENT_CAP),
    successCount,
    deniedCount,
    errorCount,
  };
}

/** Format the manifest as a markdown block injected before the synthesis nudge. */
export function formatManifestBlock(manifest: ToolManifest): string {
  if (
    manifest.recent.length === 0 &&
    manifest.successCount === 0 &&
    manifest.deniedCount === 0 &&
    manifest.errorCount === 0
  ) {
    return "";
  }
  const lines: string[] = ["## Completed so far"];
  const totals: string[] = [];
  if (manifest.successCount) totals.push(`${manifest.successCount} succeeded`);
  if (manifest.deniedCount) totals.push(`${manifest.deniedCount} denied`);
  if (manifest.errorCount) totals.push(`${manifest.errorCount} errored`);
  if (totals.length) lines.push(`Tool calls: ${totals.join(", ")}.`);
  if (manifest.recent.length) {
    lines.push("Recent (oldest → newest):");
    for (const r of manifest.recent) {
      lines.push(`- ${r.name}${r.summary ? ` (${r.summary})` : ""}`);
    }
  }
  if (manifest.progressNote) {
    lines.push("", manifest.progressNote);
  }
  return lines.join("\n");
}

/** Build the synthesis nudge with optional plan-mode addendum and manifest block. */
export function buildSynthesisNudge(planMode: boolean, manifest?: ToolManifest): string {
  const manifestBlock = manifest ? formatManifestBlock(manifest) : "";
  const base = planMode
    ? MAX_ROUNDS_SYNTHESIS_NUDGE + MAX_ROUNDS_SYNTHESIS_PLAN_ADDENDUM
    : MAX_ROUNDS_SYNTHESIS_NUDGE;
  return manifestBlock ? `${manifestBlock}\n\n${base}` : base;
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
  const manifest = buildToolManifest(baseMessages);
  // Phase C3 + F: pull the model's most recent update_progress note into the
  // manifest so the synthesis round sees its own running plan.
  const progressNote = formatProgressBlock(getProgress(conversationId));
  if (progressNote) manifest.progressNote = progressNote;
  synthesisMessages.push({ role: "user", content: buildSynthesisNudge(!!planMode, manifest) });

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
      thinkingBudget: preset?.thinkingBudget,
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

  // Synthesis round is round (effectiveMaxRounds ?? MAX_ROUNDS)+1 —
  // tracked only for log lines so it lines up with the request's actual cap.
  const synthesisRoundLabel = `${(deps.effectiveMaxRounds ?? MAX_ROUNDS) + 1}/synthesis`;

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
