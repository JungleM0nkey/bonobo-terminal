// ---------------------------------------------------------------------------
// Public callback surface for the chat SSE stream. Kept in its own file so
// dispatcher / reader / streamer can import the type without circular deps.
// ---------------------------------------------------------------------------

export interface SSECallbacks {
  onToken: (token: string) => void;
  onThinking: (token: string) => void;
  onTools: (names: string[]) => void;
  onToolResult: (data: {
    tool_call_id: string;
    result: string | { content: string; status: string; toolCallId: string };
  }) => void;
  onToolCalls?: (calls: Array<{ id: string; name: string; arguments: unknown }>) => void;
  onToolExecuting?: (data: { tool_call_id: string; name: string; status?: string }) => void;
  /** Live partial value of an authored-content arg (write_file/exec_script/exec_tool_chain).
   *  Fires BEFORE the eventual `tool_calls` event — `name` lets the frontend
   *  create an eager placeholder so the live preview can render immediately.
   *  `partial` is the FULL accumulated value so far — frontend should replace, not concat. */
  onToolCallArgDelta?: (data: {
    tool_call_id: string;
    name: string;
    arg: "content" | "script" | "code";
    partial: string;
  }) => void;
  onUsage?: (usage: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  }) => void;
  /** Per-tool-round usage snapshot. Fires once after each round completes;
   *  the frontend appends to the assistant message's `roundUsage` array so
   *  the 3D context-tree sidebar can render a per-round breakdown. The
   *  end-of-turn `usage` event still carries cumulative totals. */
  onRoundUsage?: (data: {
    round: number;
    promptTokens: number;
    completionTokens: number;
    ms: number;
  }) => void;
  onFallback?: (data: { from: string; reason: string; retryAfter?: number | null }) => void;
  onContentRollback?: (chars: number) => void;
  onRateLimit?: (data: { error: string; retryAfter?: number | null }) => void;
  onAuthError?: (data: { error: string; status: number }) => void;
  /** Phase D: the orchestrator's round loop hit the budget. Frontend should
   *  attach the payload to the active assistant message so a "Continue this
   *  task" CTA can render once the stream ends. */
  onMaxRoundsHit?: (data: {
    roundsUsed: number;
    toolCallsCompleted: number;
    hadPendingToolCalls: boolean;
    contentLength: number;
  }) => void;
  /** Server-emitted idle warning. The stream is still alive — the upstream
   *  LLM has gone silent past the soft (~30s) or hard (~60s) tier. Triggers
   *  the slow/stalled chip in the assistant bubble. */
  onStreamWarning?: (data: {
    tier: "soft" | "hard";
    silentMs: number;
    message?: string;
  }) => void;
  /** Client-side transport stall warning. Fires when NO SSE event has
   *  arrived in `softMs` (default 35s — 5s grace past the server's 30s
   *  soft warn). Separate from `onStreamWarning`, which arrives over
   *  the stream while the transport is healthy. */
  onClientStallWarning?: (silentMs: number) => void;
  /** Inline install-pipeline progress (Phase C, 2026-05-13). Bridged
   *  from `installPipelineEvents` by the `install_model_for_hardware`
   *  macro tool so the chat can render the run inline instead of
   *  polling /api/install-runs/:id/sse separately. */
  onInstallProgress?: (data: {
    runId: string;
    phase:
      | "resolving" | "selecting" | "downloading" | "benching"
      | "tuning" | "activating" | "done" | "failed" | "cancelled"
      | "awaiting_clarification";
    bytesDone: number | null;
    bytesTotal: number | null;
    message?: string;
    candidates?: Array<{
      repoId: string;
      trustTier: "official" | "trusted-requanter" | "community";
      variant: string;
      paramsB: number | null;
      fitsAtAll: boolean;
    }>;
  }) => void;
  onDone: () => void;
  onError: (error: Error) => void;
}
