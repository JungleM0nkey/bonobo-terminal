/**
 * round/toolBatchExecutor.ts
 *
 * Executes a batch of tool calls, recording results in message history and
 * sending SSE progress events.
 */

import { truncateContent } from "../context/index.js";
import { executeTool as defaultExecuteTool } from "../../tools/toolExecutor.js";
import { needsApproval, getRiskTier } from "../../tools/toolRouter.js";

type ExecuteToolFn = typeof defaultExecuteTool;

export interface ExecuteToolBatchDeps {
  executeTool?: ExecuteToolFn;
}
import { emitChatEvent } from "../sseEmitter.js";
import { llamaManager } from "../../llama/index.js";
import { recordToolCall } from "../../telemetryCollector.js";
import { fingerprintToolCall } from "../utils/toolCallFingerprint.js";
import type { RoundTelemetry } from "../../telemetryCollector.js";
import type { ToolCall } from "../../../types/index.js";
import {
  DISCOVERY_TOOLS,
  MAX_DISCOVERY_RESULT_CHARS,
  MAX_TOOL_RESULT_CHARS,
  isCliDiscoveryCommand,
} from "./roundState.js";
import type { RoundStateStore } from "./roundState.js";
import type { RoundToolContext, RoundContext } from "./types.js";

/**
 * Execute a batch of tool calls, recording results in message history and
 * sending SSE progress events. Extracted from the inline tool-call handler
 * to keep `executeRound` readable.
 */
export async function executeToolBatch(
  toolCalls: ToolCall[],
  state: RoundStateStore,
  toolCtx: RoundToolContext,
  context: RoundContext,
  roundAbortCtrl: AbortController,
  currentRound: RoundTelemetry | null,
  writeSSE: (data: string) => Promise<void>,
  deps: ExecuteToolBatchDeps = {},
): Promise<void> {
  const { isLocalRequest } = context;
  const executeToolFn = deps.executeTool ?? defaultExecuteTool;

  // Pre-compute approval batch info before the tool loop
  const approvalRequired = toolCalls.filter((tc) =>
    needsApproval(tc.name, tc.arguments),
  );
  let approvalsSeen = 0;

  for (const tc of toolCalls) {
    state.addUsedToolName(tc.name);

    // Duplicate failed call detection: if the same tool+args already failed in
    // this request, short-circuit with an error instead of retrying.
    const callKey = `${tc.name}:${JSON.stringify(tc.arguments)}`;
    if (state.hasFailedToolCallKey(callKey)) {
      state.appendMessage({
        role: "tool",
        content: `Error: This exact ${tc.name} call already failed earlier in this request. Try a different approach or different arguments.`,
        tool_call_id: tc.id,
      });
      await emitChatEvent(writeSSE, {
        type: "tool_result",
        tool_call_id: tc.id,
        result: { content: "Duplicate failed call \u2014 skipped", status: "error" },
      });
      continue;
    }

    // Notify frontend that tool execution is starting
    await emitChatEvent(writeSSE, {
      type: "tool_executing",
      tool_call_id: tc.id,
      name: tc.name,
    });

    const toolStartMs = Date.now();
    const isApprovalTool = approvalRequired.includes(tc);
    if (isApprovalTool) approvalsSeen++;
    const toolResult = await executeToolFn(
      toolCtx.conversationId,
      tc,
      isApprovalTool
        ? { index: approvalsSeen, total: approvalRequired.length }
        : undefined,
      {
        onProgress: (status: string) => {
          // Reset round timeout — the tool is alive and making progress
          context.resetRoundTimer?.();
          emitChatEvent(writeSSE, {
            type: "tool_executing",
            tool_call_id: tc.id,
            name: tc.name,
            status,
          }).catch(() => {});
        },
        // Phase C2 (2026-05-13): structured-event passthrough for tools
        // like install_model_for_hardware that need to emit a richer
        // event (install_progress) than the legacy string-only
        // tool_executing channel.
        emitSse: (event) => {
          context.resetRoundTimer?.();
          emitChatEvent(writeSSE, event).catch(() => {});
        },
        signal: roundAbortCtrl.signal,
        uploadedImagePath: toolCtx.uploadedImagePath,
      },
    );
    // Tool completion counts as inference progress -- reset stall detector
    if (isLocalRequest) llamaManager.markChunkReceived();

    // Record tool call telemetry
    if (currentRound) {
      const status = toolResult.status as "success" | "error" | "denied";
      recordToolCall(currentRound, {
        id: tc.id,
        name: tc.name,
        riskTier: getRiskTier(tc.name, tc.arguments),
        approved: status !== "denied",
        durationMs: Date.now() - toolStartMs,
        resultStatus: status,
        resultLength: toolResult.content.length,
        arguments: tc.arguments,
        errorMessage: status === "error" ? toolResult.content.slice(0, 200) : undefined,
      });
    }

    // Track failed calls for duplicate detection
    if (toolResult.status === "error") {
      state.addFailedToolCallKey(callKey);
    } else if (toolResult.status === "success") {
      // Anti-thrash (Phase B1): record fingerprint of successful tool calls so
      // the redundant-tool nudge can detect when the model re-runs the same
      // call in a later round. Failures are tracked separately via callKey above.
      const fp = fingerprintToolCall(tc.name, tc.arguments);
      state.recordToolCallFingerprint(fp, state.getRoundNumber());
    }

    const isDiscovery =
      DISCOVERY_TOOLS.has(tc.name) ||
      (tc.name === "exec_command" &&
        isCliDiscoveryCommand(tc.arguments?.command as string));
    const charLimit = isDiscovery
      ? MAX_DISCOVERY_RESULT_CHARS
      : MAX_TOOL_RESULT_CHARS;
    state.appendMessage({
      role: "tool",
      content: truncateContent(toolResult.content, charLimit),
      tool_call_id: tc.id,
    });

    // Track consecutive web_scrape failures for warning injection
    if (tc.name === "web_scrape") {
      if (toolResult.status === "error") {
        state.incrementScrapeFailures();
      } else {
        state.resetScrapeFailures(); // Reset — only consecutive failures trigger warning
      }
    }

    // Notify frontend of tool result
    await emitChatEvent(writeSSE, {
      type: "tool_result",
      tool_call_id: tc.id,
      result: toolResult,
    });
    if (state.isStreamClosed()) break;
  }
}
