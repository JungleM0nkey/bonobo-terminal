import type { InlineToolCall } from "../types/chat";
import { useConversationStore } from "../stores/conversationStore.js";
import { useUIStore } from "../stores/uiStore.js";
import { useSettingsStore } from "../stores/settingsStore.js";
import { useRemoteModelsStore } from "../stores/remoteModelsStore.js";
import { storageService } from "../services/storageService";
import { extractSources } from "@bonobo/ui";
import { apiFetch } from "../services/api";

// ---------------------------------------------------------------------------
// "Model removed/deprecated" detection — runs against any chat error message
// (HTTP error from streamChat, or `event: "error"` SSE payloads from the
// orchestrator). When the active preset is remote and the upstream signal
// looks like a missing/deprecated model, we optimistically flip the matching
// RemoteModel's `deprecated` flag so the picker chip + composer banner
// surface immediately (the next catalog SSE refresh fills in `replacedBy`).
// Two signals are matched: explicit 404 status, and 4xx bodies whose text
// matches the unknown-model pattern.
// ---------------------------------------------------------------------------
const MODEL_REMOVED_PATTERN =
  /unknown.?model|model.+(?:not.+found|removed|deprecated)/i;

function looksLikeModelRemoved(message: string): boolean {
  // streamChat throws `Chat request failed: 404 …`; SSE error events surface
  // the upstream provider message verbatim. We match both shapes.
  if (/\b404\b/.test(message)) return true;
  if (/\b400\b/.test(message) && MODEL_REMOVED_PATTERN.test(message)) return true;
  return MODEL_REMOVED_PATTERN.test(message);
}

function maybeMarkActivePresetDeprecated(message: string): void {
  if (!looksLikeModelRemoved(message)) return;
  const ui = useUIStore.getState();
  if (!ui.presetIsRemote) return;
  const activePresetId = useSettingsStore.getState().model;
  if (!activePresetId) return;
  const remoteStore = useRemoteModelsStore.getState();
  const hit = remoteStore.enabled.find((m) => m.presetId === activePresetId);
  if (!hit) return;
  remoteStore.markDeprecated(hit.providerId, hit.modelId);
}

export interface StreamState {
  accumulated: string;
  accumulatedThinking: string;
  contentDirty: boolean;
  thinkingDirty: boolean;
  flushTimerId: ReturnType<typeof setTimeout> | null;
  /** Track tool call id → name so onToolResult can detect save_memory completions */
  pendingToolCalls: Map<string, string>;
  /** Counter for orchestrator rounds (incremented on each tool_calls SSE event) */
  toolRound: number;
}

interface StreamCallbacksOptions {
  conversationId: string;
  streamStart: number;
  state: StreamState;
  abortControllers: Map<string, AbortController>;
}

export function createStreamCallbacks(opts: StreamCallbacksOptions) {
  const { conversationId, streamStart, state, abortControllers } = opts;

  function scheduleFlush() {
    if (state.flushTimerId !== null) return;
    state.flushTimerId = setTimeout(() => {
      state.flushTimerId = null;
      if (state.contentDirty) {
        useConversationStore.getState().updateLastMessage(conversationId, state.accumulated);
        state.contentDirty = false;
      }
      if (state.thinkingDirty) {
        useConversationStore.getState().updateLastMessageThinking(conversationId, state.accumulatedThinking);
        state.thinkingDirty = false;
      }
    }, 80);
  }

  /** Cancel pending flush timer, flush any buffered content/thinking, clear streaming state. */
  function flushAndCleanup() {
    if (state.flushTimerId !== null) { clearTimeout(state.flushTimerId); state.flushTimerId = null; }
    const convStore = useConversationStore.getState();
    if (state.contentDirty) convStore.updateLastMessage(conversationId, state.accumulated);
    if (state.thinkingDirty) convStore.updateLastMessageThinking(conversationId, state.accumulatedThinking);
    useUIStore.getState().setStreaming(conversationId, false);
    abortControllers.delete(conversationId);
  }

  /** Read final conversation state and persist the last assistant message. */
  function persistLastAssistantMessage() {
    const finalConv = useConversationStore.getState().conversations.get(conversationId);
    if (finalConv && finalConv.messages.length > 0) {
      const lastMsg = finalConv.messages[finalConv.messages.length - 1];
      if (lastMsg.role === "assistant") {
        storageService.saveMessage(conversationId, lastMsg);
      }
    }
  }

  return {
    onToken: (token: string) => {
      state.accumulated += token;
      state.contentDirty = true;
      scheduleFlush();
    },
    onTools: (names: string[]) => {
      useUIStore.getState().setActiveTools(names);
    },
    onThinking: (token: string) => {
      state.accumulatedThinking += token;
      state.thinkingDirty = true;
      scheduleFlush();
    },
    onToolExecuting: (data: { tool_call_id: string; name: string; status?: string }) => {
      if (data.name === "exec_command" || data.name === "bash" || data.name === "run_command" || data.name === "execute_command") {
        const uiState = useUIStore.getState();
        // Terminal is never hidden, so no visibility check needed
        if (uiState.activeRightTab !== "terminal") {
          uiState.setActiveRightTab("terminal");
        }
      }
      // Update tool call progress text (e.g., "Downloading 45%")
      if (data.status) {
        useConversationStore.getState().updateToolCallProgress(conversationId, data.tool_call_id, data.status);
      }
    },
    onContentRollback: (chars: number) => {
      // Roll back content that was streamed during a tool-call round.
      // Models like GLM-5.1 leak write_file argument content into the
      // content stream; the backend detects this when tool calls complete
      // and tells us to trim it from the displayed message.
      if (chars > 0 && state.accumulated.length >= chars) {
        state.accumulated = state.accumulated.slice(0, -chars);
      } else if (chars > 0) {
        state.accumulated = "";
      }
      // Cancel pending timer and flush the trimmed content immediately
      if (state.flushTimerId !== null) { clearTimeout(state.flushTimerId); state.flushTimerId = null; }
      useConversationStore.getState().updateLastMessage(conversationId, state.accumulated);
      state.contentDirty = false;
    },
    onToolCallArgDelta: (data: { tool_call_id: string; name: string; arg: string; partial: string }) => {
      useConversationStore.getState().updateToolCallStreamingArg(
        conversationId,
        data.tool_call_id,
        data.name,
        data.arg,
        data.partial,
      );
    },
    onToolCalls: (calls: Array<{ id: string; name: string; arguments: unknown }>) => {
      state.toolRound++;
      const round = state.toolRound;
      const inlineCalls: InlineToolCall[] = calls.map((c) => ({
        id: c.id,
        name: c.name,
        arguments: (c.arguments ?? {}) as Record<string, unknown>,
        status: "running" as const,
        round,
      }));
      // Track tool call id → name for detecting memory saves in onToolResult
      for (const c of calls) state.pendingToolCalls.set(c.id, c.name);
      useConversationStore.getState().addLastMessageToolCalls(conversationId, inlineCalls);
    },
    onToolResult: (data: { tool_call_id: string; result: string | { content: string; status: string; toolCallId: string } }) => {
      const resultText = typeof data.result === 'string' ? data.result : data.result.content;
      const resultStatus = typeof data.result === 'object' && data.result.status === 'error' ? 'error' as const : 'done' as const;
      useConversationStore.getState().updateLastMessageToolResult(conversationId, data.tool_call_id, resultText, resultStatus);
      // Notify KnowledgeView when a memory is saved successfully
      const toolName = state.pendingToolCalls.get(data.tool_call_id);
      if (toolName === "save_memory" && resultStatus === "done") {
        useUIStore.getState().signalMemorySaved();
      }
      state.pendingToolCalls.delete(data.tool_call_id);
    },
    onAuthError: (data: { error: string; status: number }) => {
      const errorBlock = `\n\n<!--AUTH_ERROR:${data.error}-->`;
      state.accumulated = state.accumulated ? state.accumulated + errorBlock : errorBlock;
      state.contentDirty = true;
      flushAndCleanup();
    },
    onRateLimit: (data: { error: string; retryAfter?: number | null }) => {
      if (state.flushTimerId !== null) { clearTimeout(state.flushTimerId); state.flushTimerId = null; }
      const retryMsg = data.retryAfter ? ` (retry in ${data.retryAfter}s)` : "";
      useConversationStore.getState().updateLastMessage(
        conversationId,
        `*Rate limit reached${retryMsg}. ${data.error}*`
      );
    },
    onFallback: (data: { from: string; reason: string; retryAfter?: number | null }) => {
      const notice = data.reason === "rate_limit"
        ? `Remote model rate limited — falling back to local model`
        : `Remote model unavailable — falling back to local model`;
      state.accumulated = `*${notice}*\n\n`;
      state.contentDirty = true;
      scheduleFlush();
    },
    onUsage: (usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number }) => {
      const elapsed = (Date.now() - streamStart) / 1000;
      const speed = elapsed > 0 ? usage.completion_tokens / elapsed : 0;
      const uiState = useUIStore.getState();
      uiState.setStreamingStats({
        tokens: usage.completion_tokens,
        speed,
        contextUsed: usage.prompt_tokens,
      });
      // Save per-message token stats
      useConversationStore.getState().updateLastMessageTokenStats(conversationId, {
        totalTokens: usage.completion_tokens,
        tokensPerSecond: Math.round(speed * 10) / 10,
      });
      // Report cost to backend for remote providers with pricing
      if (uiState.presetIsRemote && uiState.presetProvider && uiState.presetPricing) {
        apiFetch("/api/synthetic/usage", {
          method: "POST",
          body: JSON.stringify({
            provider: uiState.presetProvider,
            inputTokens: usage.prompt_tokens,
            outputTokens: usage.completion_tokens,
            inputPerMillion: uiState.presetPricing.inputPerMillion,
            outputPerMillion: uiState.presetPricing.outputPerMillion,
          }),
        }).catch(() => {}); // fire-and-forget
      }
    },
    onDone: () => {
      flushAndCleanup();

      // Extract source citations from web tool calls
      const convStore = useConversationStore.getState();
      const conv = convStore.conversations.get(conversationId);
      if (conv && conv.messages.length > 0) {
        const lastMsg = conv.messages[conv.messages.length - 1];
        const sources = extractSources(lastMsg.inlineToolCalls);
        if (sources.length > 0) {
          convStore.updateLastMessageSources(conversationId, sources);
        }
      }

      persistLastAssistantMessage();
      useUIStore.getState().signalMessageComplete();
    },
    onError: (error: Error) => {
      console.error("Chat streaming error:", error);
      // Optimistic deprecation signal: a 404 / "unknown model" failure on a
      // remote preset means the upstream catalog has likely sunset the
      // model. Flip the local `deprecated` flag so the picker chip + banner
      // show up before the next catalog refresh confirms it. Existing error
      // UX continues unchanged below — this is purely additive state.
      maybeMarkActivePresetDeprecated(error.message);
      const errorBlock = `\n\n<!--ERROR:${error.message}-->`;
      state.accumulated = state.accumulated ? state.accumulated + errorBlock : errorBlock;
      state.contentDirty = true;
      flushAndCleanup();

      // Mark any in-flight tool calls as errored so they don't stay stuck at "running"
      const convStore = useConversationStore.getState();
      const conv = convStore.conversations.get(conversationId);
      if (conv && conv.messages.length > 0) {
        const lastMsg = conv.messages[conv.messages.length - 1];
        for (const tc of lastMsg.inlineToolCalls ?? []) {
          if (tc.status === "running") {
            convStore.updateLastMessageToolResult(conversationId, tc.id, "Stream aborted", "error");
          }
        }
      }

      persistLastAssistantMessage();
    },
  };
}
