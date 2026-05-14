/**
 * round/types.ts
 *
 * Shared type interfaces for per-round execution.
 */

export interface RoundToolContext {
  conversationId: string;
  uploadedImagePath?: string;
}

/** Contextual parameters for a single streaming round.
 *  Groups request-scoped values that stay constant across the round. */
export interface RoundContext {
  conversationId: string;
  logTag: string;
  uploadedImagePath?: string;
  isLocalRequest: boolean;
  isRemote: boolean;
  stallTimeoutMs: number;
  /** Soft idle tier — emits `stream_warning` tier=soft. 0 = disabled. */
  stallWarnSoftMs?: number;
  /** Hard idle tier — emits `stream_warning` tier=hard. 0 = disabled. */
  stallWarnHardMs?: number;
  /** Reset the round timeout countdown. Called when a long-running tool
   *  sends a progress heartbeat to prove it's still alive — and now also
   *  on every upstream chunk so a chatty-but-slow stream isn't killed
   *  by the separate round timeout (Phase A1, 2026-05-13). */
  resetRoundTimer?: () => void;
  /** True when the chat template prepends `<think>` and --reasoning-format
   *  is not set. The interceptor starts in thinking mode. */
  thinkInTemplate?: boolean;
}

/** Result of processing one streaming round. */
export interface RoundResult {
  /** Whether tool calls were made (loop should continue). */
  hasToolCalls: boolean;
  /** Content accumulated in this round. */
  assistantContent: string;
  /** Usage stats reported by the LLM for this round. */
  roundUsage: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null;
  /** Whether the stream ended with [DONE] and the orchestrator should return. */
  streamDone: boolean;
  /** Telemetry finish reason for this round.
   *  - "stop": normal completion (model finished, [DONE] received)
   *  - "tool_calls": round ended with tool calls (will continue)
   *  - "error": no-body or handled stream error (stall/abort)
   *  - "stalled": stream stall timeout
   *  - "timeout": round timeout exceeded
   */
  finishReason: "stop" | "tool_calls" | "error" | "stalled" | "timeout";
}
