import { useCallback } from "react";
import { useAppStore } from "../stores/appStore";
import { useChat } from "./useChat";
import { parseSlashCommand, executeSlashCommand } from "../services/slashCommands";
import { captureScreenshot } from "../services/screenshotService";
import { startRecording, stopRecording, isRecording } from "../services/recordingService";
import { storageService } from "../services/storageService";
import { apiFetch } from "../services/api";
import type { ChatMessage, WidgetData } from "../types/chat";

interface UseChatActionsOptions {
  showToast: (text: string) => void;
  chatContentRef: React.RefObject<HTMLDivElement | null>;
  setFlashKey: React.Dispatch<React.SetStateAction<number>>;
}

/**
 * Encapsulates all message-sending orchestration:
 * slash command interception, screenshot capture,
 * debug dump export, and conversation creation.
 */
export function useChatActions({
  showToast,
  chatContentRef,
  setFlashKey,
}: UseChatActionsOptions) {
  const { sendMessage } = useChat();

  // --- Tab context menu: screenshot ---
  const handleTabScreenshot = useCallback(
    async (convId: string) => {
      const state = useAppStore.getState();
      // Switch to the target tab first so it renders
      if (state.activeConversationId !== convId) {
        state.setActiveConversation(convId);
        // Wait two frames for React to render the new conversation
        await new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r)),
        );
      }
      const conv = useAppStore.getState().conversations.get(convId);
      if (!chatContentRef.current || !conv || conv.messages.length === 0) {
        showToast("No messages to capture");
        return;
      }
      try {
        await captureScreenshot(chatContentRef.current);
        setFlashKey((k) => k + 1);
        showToast("Screenshot saved and copied to clipboard");
        // Auto-open screenshots tab so user sees the new capture
        useAppStore.getState().setActiveRightTab("screenshots");
      } catch (err) {
        // Clipboard may fail on Firefox after tab switch (user activation expired),
        // but the server-side save in captureScreenshot may have still worked.
        const msg =
          err instanceof Error && err.message.includes("clipboard")
            ? "Screenshot saved (clipboard copy failed)"
            : "Failed to capture screenshot";
        showToast(msg);
      }
    },
    [showToast, chatContentRef, setFlashKey],
  );

  // --- Tab context menu: debug dump ---
  const handleTabDump = useCallback(
    async (convId: string) => {
      try {
        const res = await apiFetch(`/api/chat/${convId}/debug-dump`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const serverDump = await res.json();

        const conv = useAppStore.getState().conversations.get(convId);
        const dump = {
          ...serverDump,
          conversation: {
            ...serverDump.conversation,
            messageCount: conv?.messages.length ?? 0,
            firstMessageAt: conv?.messages[0]?.timestamp
              ? new Date(conv.messages[0].timestamp).toISOString()
              : null,
            lastMessageAt: conv?.messages.length
              ? new Date(
                  conv.messages[conv.messages.length - 1].timestamp,
                ).toISOString()
              : null,
          },
          messages: conv?.messages ?? [],
        };

        const blob = new Blob([JSON.stringify(dump, null, 2)], {
          type: "application/json",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `dump-${convId.slice(0, 8)}-${Date.now()}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 200);

        const reqCount = serverDump.requests?.length ?? 0;
        const msgCount = conv?.messages.length ?? 0;
        showToast(
          `Debug dump saved (${reqCount} requests, ${msgCount} messages)`,
        );
      } catch {
        showToast("Failed to export debug dump");
      }
    },
    [showToast],
  );

  /** Add a system notification message to the active conversation. */
  const addSystemMessage = useCallback(
    (conversationId: string, text: string, widget?: WidgetData) => {
      const msg: ChatMessage = {
        id: crypto.randomUUID(),
        role: "system",
        content: text,
        timestamp: Date.now(),
        widget,
      };
      useAppStore.getState().addMessage(conversationId, msg);
      storageService.saveMessage(conversationId, msg);
    },
    [],
  );

  // --- Main send handler ---
  const handleSend = useCallback(
    async (message: string, file?: File) => {
      const state = useAppStore.getState();

      // --- Slash command interception ---
      const parsed = parseSlashCommand(message);
      if (parsed) {
        // /screenshot needs DOM access — handle before executeSlashCommand
        // to avoid an unnecessary async gap (Clipboard API needs user activation)
        if (parsed.command === "/screenshot") {
          const convId = state.activeConversationId;
          if (!convId) {
            showToast("No messages to capture");
            return;
          }
          await handleTabScreenshot(convId);
          return;
        }

        if (parsed.command === "/resources") {
          state.toggleResources();
          return;
        }

        if (parsed.command === "/record") {
          if (isRecording()) {
            showToast("Already recording — use /stop-record to stop");
            return;
          }
          try {
            await startRecording(() => {
              useAppStore.getState().setRecording(false);
            });
            useAppStore.getState().setRecording(true);
            showToast("Recording started");
          } catch (err) {
            const msg = err instanceof Error ? err.message : "Failed to start";
            showToast(`Recording failed: ${msg}`);
          }
          return;
        }

        if (parsed.command === "/stop-record") {
          if (!isRecording()) {
            showToast("Not recording — use /record to start");
            return;
          }
          try {
            const filename = await stopRecording();
            useAppStore.getState().setRecording(false);
            showToast(`Recording saved: ${filename}`);
          } catch (err) {
            useAppStore.getState().setRecording(false);
            const msg = err instanceof Error ? err.message : "Failed to stop";
            showToast(`Stop failed: ${msg}`);
          }
          return;
        }

        if (parsed.command === "/dump") {
          const convId = state.activeConversationId;
          if (!convId) {
            showToast("No active conversation to dump");
            return;
          }
          await handleTabDump(convId);
          return;
        }

        const result = await executeSlashCommand(
          parsed.command,
          parsed.args,
          state.activeConversationId,
        );
        // For /clear, the conversation is already removed — nothing to show
        if (parsed.command === "/clear") return;

        // Toast-style results float in top-right and fade away
        if (result.toast) {
          showToast(result.systemMessage);
          return;
        }

        // Ensure a conversation exists for the system message
        let convId = state.activeConversationId;
        if (!convId) {
          convId = crypto.randomUUID();
          const now = Date.now();
          const conv = {
            id: convId,
            title: parsed.command,
            model: "",
            cwd: "",
            messages: [] as never[],
            createdAt: now,
            updatedAt: now,
          };
          state.addConversation(conv);
          state.setActiveConversation(convId);
          storageService.saveConversation(conv);
          // Register with backend (server needs conversation for CWD tracking)
          await apiFetch("/api/conversations", {
            method: "POST",
            body: JSON.stringify({ id: convId, title: conv.title, cwd: conv.cwd }),
          }).catch(() => {});
        }

        addSystemMessage(convId, result.systemMessage, result.widget);
        return;
      }

      // --- Normal message flow ---
      let convId = state.activeConversationId;

      if (!convId) {
        convId = crypto.randomUUID();
        const now = Date.now();
        const conv = {
          id: convId,
          title: message.slice(0, 50),
          model: "",
          cwd: "",
          messages: [] as never[],
          createdAt: now,
          updatedAt: now,
        };
        state.addConversation(conv);
        state.setActiveConversation(convId);
        storageService.saveConversation(conv);
        // Register with backend before sending chat (server needs conversation for CWD)
        await apiFetch("/api/conversations", {
          method: "POST",
          body: JSON.stringify({ id: convId, title: conv.title, cwd: conv.cwd }),
        }).catch(() => {});
      }

      sendMessage(convId, message, file);
    },
    [
      sendMessage,
      addSystemMessage,
      handleTabScreenshot,
      handleTabDump,
      showToast,
    ],
  );

  return { handleSend, handleTabScreenshot, handleTabDump };
}
