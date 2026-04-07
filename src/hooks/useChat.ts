import { useCallback } from "react";
import { useConversationStore } from "../stores/conversationStore.js";
import { useUIStore } from "../stores/uiStore.js";
import { useSettingsStore } from "../stores/settingsStore.js";
import { streamChat, streamChatWithFile } from "../services/chatService";
import { storageService } from "../services/storageService";
import type { ChatMessage, ContentPart } from "../types/chat";
import { extractTextContent } from "../utils/content";
import { fileToDataUrl } from "../utils/fileToDataUrl";
import { createStreamCallbacks } from "../utils/streamCallbacks";
import type { StreamState } from "../utils/streamCallbacks";

const abortControllers = new Map<string, AbortController>();

/** Abort an in-flight stream for a specific conversation. Safe to call if no stream is active. */
export function abortStream(conversationId: string): void {
  abortControllers.get(conversationId)?.abort();
  abortControllers.delete(conversationId);
  useUIStore.getState().setStreaming(conversationId, false);
}

/** Abort all in-flight streams. Used when clearing all conversations. */
export function abortAllStreams(): void {
  for (const [id, ctrl] of abortControllers) {
    ctrl.abort();
    useUIStore.getState().setStreaming(id, false);
  }
  abortControllers.clear();
}

export function useChat() {
  const sendMessage = useCallback(
    async (conversationId: string, message: string, file?: File) => {
      // Read fresh state at call time to avoid stale closures
      const state = useConversationStore.getState();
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

      useUIStore.getState().setStreaming(conversationId, true);
      // Abort any in-flight request for this conversation (prevents orphaned streams on rapid re-send)
      abortControllers.get(conversationId)?.abort();
      abortControllers.set(conversationId, new AbortController());

      const streamStart = Date.now();

      // Mutable state for timer-buffered updates — passed to callback factory
      const streamState: StreamState = {
        accumulated: "",
        accumulatedThinking: "",
        contentDirty: false,
        thinkingDirty: false,
        flushTimerId: null,
        pendingToolCalls: new Map(),
        toolRound: 0,
      };

      const callbacks = createStreamCallbacks({
        conversationId,
        streamStart,
        state: streamState,
        abortControllers,
      });

      const historyForWire = [...conv.messages];

      const ctrl = abortControllers.get(conversationId);
      if (!ctrl) return;

      try {
        if (file) {
          await streamChatWithFile(
            message,
            conversationId,
            historyForWire,
            useSettingsStore.getState().model,
            file,
            callbacks,
            ctrl.signal
          );
        } else {
          await streamChat(
            message,
            conversationId,
            historyForWire,
            useSettingsStore.getState().model,
            callbacks,
            ctrl.signal
          );
        }
      } catch (err) {
        // Delegate to onError for proper RAF cleanup, content flush, and persistence
        callbacks.onError(err instanceof Error ? err : new Error(String(err)));
      }
    },
    []
  );

  const regenerate = useCallback(
    async (conversationId: string) => {
      const state = useConversationStore.getState();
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
      useUIStore.getState().setStreaming(conversationId, false);
    }
  }, []);

  return { sendMessage, regenerate, stopStreaming };
}
