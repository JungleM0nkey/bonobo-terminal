import { useCallback } from "react";
import { useAppStore } from "../stores/appStore";
import { streamChat, streamChatWithFile } from "../services/chatService";
import { storageService } from "../services/storageService";
import type { ChatMessage, ContentPart, InlineToolCall } from "../types/chat";
import { extractSources } from "../utils/sourceExtractor";
import { extractTextContent } from "../utils/content";

const abortControllers = new Map<string, AbortController>();

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export function useChat() {
  const sendMessage = useCallback(
    async (conversationId: string, message: string, file?: File) => {
      // Read fresh state at call time to avoid stale closures
      const state = useAppStore.getState();
      const conv = state.conversations.get(conversationId);
      if (!conv) return;

      // Build user message content — multipart if file attached
      let userContent: string | ContentPart[];
      if (file) {
        const dataUrl = await fileToDataUrl(file);
        userContent = [
          { type: "text", text: message },
          { type: "image_url", image_url: { url: dataUrl } },
        ];
      } else {
        userContent = message;
      }

      // Add user message
      const userMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: "user",
        content: userContent,
        timestamp: Date.now(),
      };
      state.addMessage(conversationId, userMsg);
      storageService.saveMessage(conversationId, userMsg);

      // Create assistant placeholder
      const assistantMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: "",
        timestamp: Date.now(),
      };
      state.addMessage(conversationId, assistantMsg);

      state.setStreaming(conversationId, true);
      abortControllers.set(conversationId, new AbortController());

      let accumulated = "";
      let accumulatedThinking = "";
      const streamStart = Date.now();

      // RAF-buffered updates: accumulate tokens and flush once per frame
      // for smooth 60fps rendering even with bursty speculative decoding
      let contentDirty = false;
      let thinkingDirty = false;
      let rafId: number | null = null;

      function scheduleFlush() {
        if (rafId !== null) return;
        rafId = requestAnimationFrame(() => {
          rafId = null;
          if (contentDirty) {
            useAppStore.getState().updateLastMessage(conversationId, accumulated);
            contentDirty = false;
          }
          if (thinkingDirty) {
            useAppStore.getState().updateLastMessageThinking(conversationId, accumulatedThinking);
            thinkingDirty = false;
          }
        });
      }

      const callbacks = {
        onToken: (token: string) => {
          accumulated += token;
          contentDirty = true;
          scheduleFlush();
        },
        onTools: (names: string[]) => {
          useAppStore.getState().setActiveTools(names);
        },
        onThinking: (token: string) => {
          accumulatedThinking += token;
          thinkingDirty = true;
          scheduleFlush();
        },
        onToolExecuting: (data: { tool_call_id: string; name: string }) => {
          if (data.name === "exec_command" || data.name === "bash" || data.name === "run_command" || data.name === "execute_command") {
            const store = useAppStore.getState();
            if (store.activeRightTab !== "terminal") {
              store.setActiveRightTab("terminal");
            }
          }
        },
        onToolCalls: (calls: Array<{ id: string; name: string; arguments: unknown }>) => {
          const inlineCalls: InlineToolCall[] = calls.map((c) => ({
            id: c.id,
            name: c.name,
            arguments: (c.arguments ?? {}) as Record<string, unknown>,
            status: "running" as const,
          }));
          useAppStore.getState().addLastMessageToolCalls(conversationId, inlineCalls);
        },
        onToolResult: (data: { tool_call_id: string; result: string | { content: string; status: string; toolCallId: string } }) => {
          const resultText = typeof data.result === 'string' ? data.result : data.result.content;
          const resultStatus = typeof data.result === 'object' && data.result.status === 'error' ? 'error' as const : 'done' as const;
          useAppStore.getState().updateLastMessageToolResult(conversationId, data.tool_call_id, resultText, resultStatus);
        },
        onRateLimit: (data: { error: string; retryAfter?: number | null }) => {
          if (rafId !== null) cancelAnimationFrame(rafId);
          const retryMsg = data.retryAfter ? ` (retry in ${data.retryAfter}s)` : "";
          useAppStore.getState().updateLastMessage(
            conversationId,
            `*Rate limit reached${retryMsg}. ${data.error}*`
          );
        },
        onFallback: (data: { from: string; reason: string; retryAfter?: number | null }) => {
          const notice = data.reason === "rate_limit"
            ? `Remote model rate limited — falling back to local model`
            : `Remote model unavailable — falling back to local model`;
          accumulated = `*${notice}*\n\n`;
          contentDirty = true;
          scheduleFlush();
        },
        onUsage: (usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number }) => {
          const elapsed = (Date.now() - streamStart) / 1000;
          const speed = elapsed > 0 ? usage.completion_tokens / elapsed : 0;
          useAppStore.getState().setStreamingStats({
            tokens: usage.completion_tokens,
            speed,
            contextUsed: usage.prompt_tokens,
          });
          // Save per-message token stats
          useAppStore.getState().updateLastMessageTokenStats(conversationId, {
            totalTokens: usage.completion_tokens,
            tokensPerSecond: Math.round(speed * 10) / 10,
          });
        },
        onDone: () => {
          // Flush any buffered content before finalizing
          if (rafId !== null) cancelAnimationFrame(rafId);
          if (contentDirty) useAppStore.getState().updateLastMessage(conversationId, accumulated);
          if (thinkingDirty) useAppStore.getState().updateLastMessageThinking(conversationId, accumulatedThinking);

          // Extract source citations from web tool calls
          const store = useAppStore.getState();
          const conv = store.conversations.get(conversationId);
          if (conv && conv.messages.length > 0) {
            const lastMsg = conv.messages[conv.messages.length - 1];
            const sources = extractSources(lastMsg.inlineToolCalls);
            if (sources.length > 0) {
              store.updateLastMessageSources(conversationId, sources);
            }
          }

          store.setStreaming(conversationId, false);
          // Persist the finalized assistant message
          const finalConv = store.conversations.get(conversationId);
          if (finalConv && finalConv.messages.length > 0) {
            const lastMsg = finalConv.messages[finalConv.messages.length - 1];
            if (lastMsg.role === "assistant") {
              storageService.saveMessage(conversationId, lastMsg);
            }
          }
        },
        onError: (error: Error) => {
          if (rafId !== null) cancelAnimationFrame(rafId);
          console.error("Chat streaming error:", error);
          if (!accumulated) {
            useAppStore.getState().updateLastMessage(
              conversationId,
              `*Error: ${error.message}*`
            );
          }
          useAppStore.getState().setStreaming(conversationId, false);
          // Persist the partial assistant message so it survives refresh
          const finalConv = useAppStore.getState().conversations.get(conversationId);
          if (finalConv && finalConv.messages.length > 0) {
            const lastMsg = finalConv.messages[finalConv.messages.length - 1];
            if (lastMsg.role === "assistant") {
              storageService.saveMessage(conversationId, lastMsg);
            }
          }
        },
      };

      const historyForWire = [...conv.messages];

      try {
        if (file) {
          await streamChatWithFile(
            message,
            conversationId,
            historyForWire,
            state.model,
            file,
            callbacks,
            abortControllers.get(conversationId)!.signal
          );
        } else {
          await streamChat(
            message,
            conversationId,
            historyForWire,
            state.model,
            callbacks,
            abortControllers.get(conversationId)!.signal
          );
        }
      } catch (err) {
        console.error("Chat error:", err);
        useAppStore.getState().setStreaming(conversationId, false);
      }
    },
    []
  );

  const regenerate = useCallback(
    async (conversationId: string) => {
      const state = useAppStore.getState();
      const conv = state.conversations.get(conversationId);
      if (!conv || conv.messages.length < 2) return;

      const lastMsg = conv.messages[conv.messages.length - 1];
      if (lastMsg.role !== "assistant") return;

      // Find the user message that preceded this assistant response
      const userMsg = conv.messages[conv.messages.length - 2];
      if (userMsg.role !== "user") return;

      const userText = extractTextContent(userMsg.content);

      // Remove the assistant message, then re-send
      state.removeLastMessage(conversationId);
      // Also remove the user message since sendMessage will re-add it
      state.removeLastMessage(conversationId);

      await sendMessage(conversationId, userText);
    },
    [sendMessage]
  );

  const stopStreaming = useCallback((conversationId?: string) => {
    if (conversationId) {
      abortControllers.get(conversationId)?.abort();
      abortControllers.delete(conversationId);
      useAppStore.getState().setStreaming(conversationId, false);
    }
  }, []);

  return { sendMessage, regenerate, stopStreaming };
}
