import type { InlineToolCall } from "../types/chat";
import { useConversationStore } from "../stores/conversationStore.js";
import { useUIStore } from "../stores/uiStore.js";
import { storageService } from "../services/storageService";
import { extractSources } from "../utils/sourceExtractor";
import { apiFetch } from "../services/api";

export interface StreamState {
  accumulated: string;
  accumulatedThinking: string;
  contentDirty: boolean;
  thinkingDirty: boolean;
  rafId: number | null;
  /** Track tool call id → name so onToolResult can detect save_memory completions */
  pendingToolCalls: Map<string, string>;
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
    if (state.rafId !== null) return;
    state.rafId = requestAnimationFrame(() => {
      state.rafId = null;
      if (state.contentDirty) {
        useConversationStore.getState().updateLastMessage(conversationId, state.accumulated);
        state.contentDirty = false;
      }
      if (state.thinkingDirty) {
        useConversationStore.getState().updateLastMessageThinking(conversationId, state.accumulatedThinking);
        state.thinkingDirty = false;
      }
    });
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
        if (uiState.activeRightTab !== "terminal") {
          uiState.setActiveRightTab("terminal");
        }
      }
      // Update tool call progress text (e.g., "Downloading 45%")
      if (data.status) {
        useConversationStore.getState().updateToolCallProgress(conversationId, data.tool_call_id, data.status);
      }
    },
    onToolCalls: (calls: Array<{ id: string; name: string; arguments: unknown }>) => {
      const inlineCalls: InlineToolCall[] = calls.map((c) => ({
        id: c.id,
        name: c.name,
        arguments: (c.arguments ?? {}) as Record<string, unknown>,
        status: "running" as const,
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
      if (state.rafId !== null) { cancelAnimationFrame(state.rafId); state.rafId = null; }
      const errorBlock = `\n\n<!--AUTH_ERROR:${data.error}-->`;
      if (state.accumulated) {
        state.accumulated += errorBlock;
        useConversationStore.getState().updateLastMessage(conversationId, state.accumulated);
      } else {
        useConversationStore.getState().updateLastMessage(conversationId, errorBlock);
      }
      useUIStore.getState().setStreaming(conversationId, false);
      abortControllers.delete(conversationId);
    },
    onRateLimit: (data: { error: string; retryAfter?: number | null }) => {
      if (state.rafId !== null) { cancelAnimationFrame(state.rafId); state.rafId = null; }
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
      // Flush any buffered content before finalizing
      if (state.rafId !== null) { cancelAnimationFrame(state.rafId); state.rafId = null; }
      const convStore = useConversationStore.getState();
      if (state.contentDirty) convStore.updateLastMessage(conversationId, state.accumulated);
      if (state.thinkingDirty) convStore.updateLastMessageThinking(conversationId, state.accumulatedThinking);

      // Extract source citations from web tool calls
      const conv = convStore.conversations.get(conversationId);
      if (conv && conv.messages.length > 0) {
        const lastMsg = conv.messages[conv.messages.length - 1];
        const sources = extractSources(lastMsg.inlineToolCalls);
        if (sources.length > 0) {
          convStore.updateLastMessageSources(conversationId, sources);
        }
      }

      useUIStore.getState().setStreaming(conversationId, false);
      abortControllers.delete(conversationId);
      // Persist the finalized assistant message
      const finalConv = useConversationStore.getState().conversations.get(conversationId);
      if (finalConv && finalConv.messages.length > 0) {
        const lastMsg = finalConv.messages[finalConv.messages.length - 1];
        if (lastMsg.role === "assistant") {
          storageService.saveMessage(conversationId, lastMsg);
        }
      }
      // Notify listeners (MemoryGraphView, etc.) that the response is complete
      useUIStore.getState().signalMessageComplete();
    },
    onError: (error: Error) => {
      if (state.rafId !== null) { cancelAnimationFrame(state.rafId); state.rafId = null; }
      console.error("Chat streaming error:", error);
      const errorBlock = `\n\n<!--ERROR:${error.message}-->`;
      const convStore = useConversationStore.getState();
      if (state.accumulated) {
        state.accumulated += errorBlock;
        convStore.updateLastMessage(conversationId, state.accumulated);
      } else {
        convStore.updateLastMessage(conversationId, errorBlock);
      }

      // Mark any in-flight tool calls as errored so they don't stay stuck at "running"
      const conv = convStore.conversations.get(conversationId);
      if (conv && conv.messages.length > 0) {
        const lastMsg = conv.messages[conv.messages.length - 1];
        for (const tc of lastMsg.inlineToolCalls ?? []) {
          if (tc.status === "running") {
            convStore.updateLastMessageToolResult(conversationId, tc.id, "Stream aborted", "error");
          }
        }
      }

      useUIStore.getState().setStreaming(conversationId, false);
      abortControllers.delete(conversationId);
      // Persist the partial assistant message so it survives refresh
      const finalConv = useConversationStore.getState().conversations.get(conversationId);
      if (finalConv && finalConv.messages.length > 0) {
        const lastMsg = finalConv.messages[finalConv.messages.length - 1];
        if (lastMsg.role === "assistant") {
          storageService.saveMessage(conversationId, lastMsg);
        }
      }
    },
  };
}
