import { useCallback } from "react";
import { useConversationStore } from "../../stores/conversationStore.js";
import { useUIStore } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { useDownloadStore } from "../../stores/downloadStore.js";
import { useChat } from "./useChat";
import { parseSlashCommand, executeSlashCommand } from "../../services/slashCommands";
import { captureScreenshot } from "../../services/screenshotService";
import { startRecording, stopRecording, isRecording } from "../../services/recordingService";
import { storageService } from "../../services/storageService";
import { apiFetch } from "../../services/api";
import type { ChatMessage, WidgetData } from "../../types/chat";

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
      const convState = useConversationStore.getState();
      const needsSwitch = convState.activeConversationId !== convId;
      // Switch to the target tab first so it renders
      if (needsSwitch) {
        convState.setActiveConversation(convId);
        // Wait two frames for React to render the new conversation
        await new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r)),
        );
      }
      const conv = useConversationStore.getState().conversations.get(convId);
      if (!chatContentRef.current || !conv || conv.messages.length === 0) {
        showToast("No messages to capture");
        return;
      }
      try {
        await captureScreenshot(chatContentRef.current, conv.title);
        setFlashKey((k) => k + 1);
        showToast("Screenshot saved and copied to clipboard");
        // Auto-open screenshots tab so user sees the new capture (skip if hidden)
        if (useSettingsStore.getState().isTabVisible("screenshots")) {
          useUIStore.getState().setActiveRightTab("screenshots");
        }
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

  // --- Tab context menu: debug dump (saves to server/dumps/ + appears in Downloads tab) ---
  const handleTabDump = useCallback(
    async (convId: string) => {
      try {
        const conv = useConversationStore.getState().conversations.get(convId);
        const res = await apiFetch(`/api/chat/${convId}/debug-dump`, {
          method: "POST",
          body: JSON.stringify({ messages: conv?.messages ?? [] }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const result = await res.json();

        // Insert into Downloads store so the entry appears immediately
        useDownloadStore.getState().addDownload({
          id: result.downloadId,
          url: `debug-dump://${convId}`,
          filename: result.filename,
          status: "complete",
          downloaded: result.totalBytes,
          total: result.totalBytes,
          speed: 0,
          percent: 100,
          path: result.path,
        });

        showToast(`Debug dump saved: ${result.filename}`);
        useUIStore.getState().setActiveRightTab("downloads");
        useUIStore.getState().highlightDownload(result.downloadId);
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
      useConversationStore.getState().addMessage(conversationId, msg);
      storageService.saveMessage(conversationId, msg);
    },
    [],
  );

  // --- Main send handler ---
  const handleSend = useCallback(
    async (message: string, file?: File) => {
      const convState = useConversationStore.getState();

      // --- Slash command interception ---
      const parsed = parseSlashCommand(message);
      if (parsed) {
        // /screenshot needs DOM access — handle before executeSlashCommand
        // to avoid an unnecessary async gap (Clipboard API needs user activation)
        if (parsed.command === "/screenshot") {
          const convId = convState.activeConversationId;
          if (!convId) {
            showToast("No messages to capture");
            return;
          }
          await handleTabScreenshot(convId);
          return;
        }

        if (parsed.command === "/resources") {
          useUIStore.getState().toggleResources();
          return;
        }

        if (parsed.command === "/record") {
          if (isRecording()) {
            showToast("Already recording — use /stop-record to stop");
            return;
          }
          try {
            await startRecording();
            useUIStore.getState().setRecording(true);
            showToast("Recording started");
          } catch (err) {
            useUIStore.getState().setRecording(false);
            if (err instanceof DOMException && err.name === "NotAllowedError") {
              showToast("Screen recording permission was denied.");
            } else {
              const msg = err instanceof Error ? err.message : "Failed to start";
              showToast(`Recording failed: ${msg}`);
            }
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
            showToast(`Recording saved: ${filename}`);
          } catch (err) {
            useUIStore.getState().setRecording(false);
            const msg = err instanceof Error ? err.message : "Failed to stop";
            showToast(`Stop failed: ${msg}`);
          }
          return;
        }

        if (parsed.command === "/dump") {
          const convId = convState.activeConversationId;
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
          convState.activeConversationId,
        );
        // For /clear, the conversation is already removed — nothing to show
        if (parsed.command === "/clear") return;

        // Toast-style results float in top-right and fade away
        if (result.toast) {
          showToast(result.systemMessage);
          return;
        }

        // Ensure a conversation exists for the system message
        let convId = convState.activeConversationId;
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
            sortOrder: now,
            planMode: useSettingsStore.getState().defaultPlanMode || undefined,
          };
          convState.addConversation(conv);
          convState.setActiveConversation(convId);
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
      let convId = convState.activeConversationId;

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
          sortOrder: now,
          planMode: useSettingsStore.getState().defaultPlanMode || undefined,
        };
        convState.addConversation(conv);
        convState.setActiveConversation(convId);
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
