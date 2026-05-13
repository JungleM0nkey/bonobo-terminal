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
  onDone: () => void;
  onError: (error: Error) => void;
}
