import { useCallback } from "react";
import { useConversationStore } from "../../stores/conversationStore.js";
import { useUIStore } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { useModelsStore } from "../../stores/modelsStore.js";
import { streamChat, streamChatWithFile } from "../../services/chatService";
import { storageService } from "../../services/storageService";
import type { ChatMessage, ContentPart } from "../../types/chat";
import { extractTextContent, fileToDataUrl } from "@bonobo/ui";
import { createStreamCallbacks } from "../../utils/streamCallbacks";
import type { StreamState } from "../../utils/streamCallbacks";
import { getBody, loadBody } from "../../services/conversationBodies.js";

const abortControllers = new Map<string, AbortController>();

// ---------------------------------------------------------------------------
// Project prompt intent detection
// ---------------------------------------------------------------------------

const CREATION_VERBS = ["create", "build", "make", "write", "generate", "develop", "code", "implement", "design", "set up", "add"];
const ARTIFACT_NOUNS = ["app", "application", "game", "page", "website", "web", "script", "tool", "component", "file", "program", "dashboard", "bot", "api", "cli", "plugin", "widget", "calculator", "todo", "chat", "server", "service", "html", "python", "typescript", "react", "project"];

function hasCreationIntent(message: string): boolean {
  const lower = message.toLowerCase();
  const hasVerb = CREATION_VERBS.some((v) => lower.includes(v));
  if (!hasVerb) return false;
  return ARTIFACT_NOUNS.some((n) => {
    const idx = lower.indexOf(n);
    if (idx === -1) return false;
    const before = idx > 0 ? lower[idx - 1] : " ";
    const after = idx + n.length < lower.length ? lower[idx + n.length] : " ";
    return /\W/.test(before) && /\W/.test(after);
  });
}

/** Pending file attachments held while the project picker is shown. */
const pendingFiles = new Map<string, File>();

/** Consume and return a pending file for the given conversation (clears it). */
export function consumePendingFile(convId: string): File | undefined {
  const file = pendingFiles.get(convId);
  pendingFiles.delete(convId);
  return file;
}

/** Drop a held pending file without consuming it (for cleanup on conversation
 *  delete). No-op when there's no entry for `convId`. */
export function deletePendingFile(convId: string): void {
  pendingFiles.delete(convId);
}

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

      // Ensure the conversation body is loaded. The active conv is already
      // loaded via setActiveConversation; this guard handles the rare case of
      // sendMessage on a non-active conv (e.g., from a floating window).
      const messages = getBody(conversationId) ?? (await loadBody(conversationId));

      // Show the project-picker widget before the first LLM call when the
      // message looks like it will create artifacts (files, scripts, apps, etc.)
      const isFirstUserMessage = messages.filter((m) => m.role === "user").length === 0;
      const hasPickerPending = messages.some((m) => m.widget?.type === "project-picker");
      if (isFirstUserMessage && conv.projectId === undefined && !hasPickerPending && hasCreationIntent(message)) {
        if (file) pendingFiles.set(conversationId, file);
        const promptMsg: ChatMessage = {
          id: crypto.randomUUID(),
          role: "system",
          content: null,
          widget: { type: "project-picker", pendingMessage: message },
          timestamp: Date.now(),
        };
        state.addMessage(conversationId, promptMsg);
        // Intentionally skip storageService.saveMessage — widget is ephemeral
        return;
      }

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

      // Create assistant placeholder — snapshot the active preset metadata
      // so the message header keeps showing the model that produced it even
      // after the user switches presets later.
      const settings = useSettingsStore.getState();
      const ui = useUIStore.getState();
      const installed = useModelsStore.getState().installed;
      const repoId = ui.presetModelPath
        ? installed.find((i) => i.modelPath === ui.presetModelPath)?.repoId
        : undefined;
      const assistantMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: "",
        timestamp: Date.now(),
        model: settings.presetLabel || settings.model || undefined,
        modelAvatarAuthor: ui.presetAvatarAuthor,
        modelIsRemote: ui.presetIsRemote,
        modelRepoId: repoId,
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

      // Snapshot the current body for the wire — `addMessage` above already
      // appended user + assistant placeholder via the store action, which
      // wrote through to the body cache.
      const historyForWire = [...(getBody(conversationId) ?? [])];

      const ctrl = abortControllers.get(conversationId);
      if (!ctrl) return;

      // Pass explicit projectId so the backend routes artifacts to the right project
      const activeProjectId = conv.projectId && conv.projectId !== "none" ? conv.projectId : undefined;
      const planMode = conv.planMode ?? false;
      // Phase B: per-conversation override beats the user's default budget.
      // Server clamps against `BONOBO_MAX_ROUNDS_CEILING` (default 30).
      const maxRounds =
        conv.maxRoundsOverride ?? useSettingsStore.getState().defaultMaxRounds;

      try {
        if (file) {
          await streamChatWithFile(
            message,
            conversationId,
            historyForWire,
            useSettingsStore.getState().model,
            file,
            callbacks,
            ctrl.signal,
            planMode || undefined,
            maxRounds
          );
        } else {
          await streamChat(
            message,
            conversationId,
            historyForWire,
            useSettingsStore.getState().model,
            callbacks,
            ctrl.signal,
            activeProjectId,
            planMode || undefined,
            maxRounds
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
      if (!conv || conv.messageCount < 2) return;

      // Ensure body is loaded for non-active regenerate paths.
      const messages = getBody(conversationId) ?? (await loadBody(conversationId));
      if (messages.length < 2) return;

      const lastMsg = messages[messages.length - 1];
      if (lastMsg.role !== "assistant") return;

      // Find the user message that preceded this assistant response
      const userMsg = messages[messages.length - 2];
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
