/**
 * round/toolBatchExecutor.ts
 *
 * Executes a batch of tool calls, recording results in message history and
 * sending SSE progress events.
 */

import { resolve } from "path";
import { statSync, realpathSync } from "fs";
import { truncateContent } from "../context/index.js";
import { executeTool as defaultExecuteTool } from "../../tools/toolExecutor.js";
import { needsApproval, getRiskTier } from "../../tools/toolRouter.js";
import { parseCommandPath } from "../../tools/commandPathParser.js";
import { getSessionState } from "../../sessionState.js";
import { createLogger } from "../../../utils/logger.js";

const log = createLogger("orchestrator");

/** Canonicalize a path against the session cwd. Resolves symlinks so the
 *  cache key matches read_file's own resolution. Returns null when the path
 *  doesn't exist (no point caching a non-existent file). */
function canonicalizePath(cwd: string, p: string): { path: string; mtimeMs: number } | null {
  try {
    const abs = resolve(cwd, p);
    const real = realpathSync(abs);
    const st = statSync(real);
    return { path: real, mtimeMs: st.mtimeMs };
  } catch {
    return null;
  }
}

/** Canonicalize a path against cwd for write classification, without
 *  requiring the file to already exist. Returns null only on parse failure. */
function canonicalizePathForWrite(cwd: string, p: string): string | null {
  try {
    return resolve(cwd, p);
  } catch {
    return null;
  }
}

/** Extract canonical write target + content fingerprint for a tool call. */
function classifyAsWrite(
  toolName: string,
  args: Record<string, unknown>,
  cwd: string,
): { canonical: { path: string }; fingerprint: string } | null {
  if (toolName === "write_file") {
    const p = String(args.path ?? "");
    const content = typeof args.content === "string" ? args.content : null;
    if (!p || content === null) return null;
    const canon = canonicalizePathForWrite(cwd, p);
    if (!canon) return null;
    return { canonical: { path: canon }, fingerprint: hashContent(content) };
  }
  if (toolName === "exec_command") {
    const cmd = String(args.command ?? args.cmd ?? "");
    if (!cmd) return null;
    const parsed = parseCommandPath(cmd);
    if (!parsed || parsed.kind !== "write-heredoc") return null;
    const canon = canonicalizePathForWrite(cwd, parsed.path);
    if (!canon) return null;
    return { canonical: { path: canon }, fingerprint: hashContent(parsed.content) };
  }
  return null;
}

/** Cheap, stable content hash for write dedup. djb2-ish — collision-resistant
 *  enough for "did the model just emit the same 23KB blob twice." */
function hashContent(s: string): string {
  let h1 = 5381 >>> 0;
  let h2 = 52711 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h1 = ((h1 * 33) ^ s.charCodeAt(i)) >>> 0;
    h2 = ((h2 * 31) ^ s.charCodeAt(i)) >>> 0;
  }
  return `${s.length.toString(36)}:${h1.toString(36)}:${h2.toString(36)}`;
}

/** Extract the canonical read target for a tool call, when it's a read. */
function classifyAsRead(
  toolName: string,
  args: Record<string, unknown>,
  cwd: string,
): { canonical: { path: string; mtimeMs: number }; lineRange?: { start: number; end: number } } | null {
  if (toolName === "read_file") {
    const p = String(args.path ?? "");
    if (!p) return null;
    const canonical = canonicalizePath(cwd, p);
    return canonical ? { canonical } : null;
  }
  if (toolName === "exec_command") {
    const cmd = String(args.command ?? args.cmd ?? "");
    if (!cmd) return null;
    const parsed = parseCommandPath(cmd);
    if (!parsed || parsed.kind !== "read") return null;
    const canonical = canonicalizePath(cwd, parsed.path);
    if (!canonical) return null;
    return { canonical, lineRange: parsed.lineRange };
  }
  return null;
}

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

  // Phase C1: within-batch dedup. Track fingerprints we've seen in *this*
  // batch so the second of [A, A, B] becomes a synthetic receipt instead of
  // a second dispatch. For cross-tool collisions (read_file vs cat) we also
  // track canonicalized paths so the cat call collides with the prior read_file.
  const seenBatchFingerprints = new Map<string, string>(); // fp -> first tool_call_id
  const seenBatchReadPaths = new Map<string, string>(); // canonical path -> first tool_call_id
  const session = getSessionState(toolCtx.conversationId);
  const cwd = session.cwd;

  for (const tc of toolCalls) {
    state.addUsedToolName(tc.name);

    // Duplicate failed call detection: if the same tool+args already failed in
    // this request, short-circuit with an error instead of retrying.
    // Phase H2 (2026-05-11): keyed via `fingerprintToolCall` so argument order
    // doesn't slip past the dedup gate (previously a plain JSON.stringify
    // hashed `{a:1,b:2}` and `{b:2,a:1}` as distinct keys).
    const callKey = fingerprintToolCall(tc.name, tc.arguments);

    // Phase C1: within-batch duplicate detection (same exact fingerprint
    // appearing twice in this batch).
    const priorCallId = seenBatchFingerprints.get(callKey);
    if (priorCallId) {
      state.incrementParallelBatchDuplicatesPrevented();
      const receipt = `[DUPLICATE IN BATCH] Identical to call ${priorCallId} in this same round; see that result.`;
      state.appendMessage({ role: "tool", content: receipt, tool_call_id: tc.id });
      await emitChatEvent(writeSSE, {
        type: "tool_result",
        tool_call_id: tc.id,
        result: { content: receipt, status: "success" },
      });
      continue;
    }

    // Phase B1+B2+C1: cross-tool batch dedup. If this is a read-equivalent
    // call AND we've already seen a read of the same canonical path in this
    // batch (read_file vs cat /x), short-circuit. Skipped when the canonical
    // path doesn't resolve (likely a stat error — let the real handler report).
    const readTarget = classifyAsRead(tc.name, tc.arguments, cwd);
    if (readTarget) {
      const priorReadCallId = seenBatchReadPaths.get(readTarget.canonical.path);
      if (priorReadCallId) {
        state.incrementParallelBatchDuplicatesPrevented();
        const receipt = `[DUPLICATE IN BATCH] Reads the same file as call ${priorReadCallId} in this round; see that result.`;
        state.appendMessage({ role: "tool", content: receipt, tool_call_id: tc.id });
        await emitChatEvent(writeSSE, {
          type: "tool_result",
          tool_call_id: tc.id,
          result: { content: receipt, status: "success" },
        });
        continue;
      }
      // Phase B1: cross-round cache hit. Cache lookup uses the live mtime; a
      // mismatch silently evicts and lets the read through.
      const receipt = state
        .getReadCache()
        .getReceiptIfCached(
          readTarget.canonical.path,
          readTarget.canonical.mtimeMs,
          state.getRoundNumber(),
          readTarget.lineRange,
        );
      if (receipt) {
        state.incrementReadCacheHits();
        state.incrementReadCacheReceipts();
        log.info(
          `[orchestrator] read cache HIT: ${readTarget.canonical.path} (round ${state.getRoundNumber()})`,
          toolCtx.conversationId,
        );
        state.appendMessage({ role: "tool", content: receipt, tool_call_id: tc.id });
        await emitChatEvent(writeSSE, {
          type: "tool_result",
          tool_call_id: tc.id,
          result: { content: receipt, status: "success" },
        });
        // Mark this batch slot as seen so duplicate-in-batch detection still works.
        seenBatchFingerprints.set(callKey, tc.id);
        seenBatchReadPaths.set(readTarget.canonical.path, tc.id);
        continue;
      }
    }

    // Phase C2: cross-round write dedup. If this tool call is a write
    // (write_file or a heredoc exec_command) and the same content was already
    // written to the same canonical path in a prior round, short-circuit.
    const writeTarget = classifyAsWrite(tc.name, tc.arguments, cwd);
    if (writeTarget) {
      const recent = state.getRecentWriteFingerprint(writeTarget.canonical.path);
      if (recent && recent.fingerprint === writeTarget.fingerprint && recent.round < state.getRoundNumber()) {
        const receipt =
          `[DUPLICATE WRITE] ${writeTarget.canonical.path} was written with identical ` +
          `content in round ${recent.round}. The write succeeded then; no need to repeat. ` +
          `Verify with read_file if needed.`;
        state.appendMessage({ role: "tool", content: receipt, tool_call_id: tc.id });
        await emitChatEvent(writeSSE, {
          type: "tool_result",
          tool_call_id: tc.id,
          result: { content: receipt, status: "success" },
        });
        continue;
      }
    }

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

      // Phase B1: populate read cache after a successful read. Re-stat after
      // execution so the mtime captured is post-read (avoids a tiny race
      // where the file is touched between our pre-check and the handler).
      if (readTarget) {
        try {
          const st = statSync(readTarget.canonical.path);
          const content = toolResult.content;
          const lineCount = content.split("\n").length;
          state.getReadCache().record(
            readTarget.canonical.path,
            st.mtimeMs,
            content.length,
            lineCount,
            state.getRoundNumber(),
          );
          // Mark within-batch dedup tracker so subsequent batch slots collide.
          seenBatchFingerprints.set(callKey, tc.id);
          seenBatchReadPaths.set(readTarget.canonical.path, tc.id);
          // Phase D2: bookkeep the per-round read counter.
          state.recordReadInCurrentRound(readTarget.canonical.path);
        } catch {
          // stat failed (e.g. read was of /proc/...) — skip caching.
        }
      } else {
        // Non-read tool: just stamp the batch fingerprint so duplicate
        // batch detection works.
        seenBatchFingerprints.set(callKey, tc.id);
      }

      // Phase B1: invalidate cache when a write succeeds, then record the
      // write fingerprint for Phase C2 cross-round dedup.
      if (writeTarget) {
        state.getReadCache().invalidate(writeTarget.canonical.path);
        state.recordWriteFingerprint(
          writeTarget.canonical.path,
          writeTarget.fingerprint,
          state.getRoundNumber(),
        );
      }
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
