import { useCallback } from "react";
import { useConversationStore } from "../../stores/conversationStore.js";
import { useUIStore } from "../../stores/uiStore.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { useDownloadStore } from "../../stores/downloadStore.js";
import { useChat } from "./useChat";
import { parseSlashCommand, executeSlashCommand } from "../../services/slashCommands";
import { captureScreenshot } from "../../services/screenshotService";
import { storageService } from "../../services/storageService";
import { apiFetch } from "../../services/api";
import type { ChatMessage, WidgetData } from "../../types/chat";
import { getBody, loadBody } from "../../services/conversationBodies.js";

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

  // --- Tab context menu: screenshot the chat panel for a specific conversation ---
  // (Distinct from the /capture overlay flow, which targets the visible app
  // surface — this one switches to a conversation first, then captures its
  // chat messages area.)
  const handleTabScreenshot = useCallback(
    async (convId: string) => {
      const convState = useConversationStore.getState();
      const needsSwitch = convState.activeConversationId !== convId;
      if (needsSwitch) {
        convState.setActiveConversation(convId);
        await new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r)),
        );
      }
      const conv = useConversationStore.getState().conversations.get(convId);
      if (!chatContentRef.current || !conv || conv.messageCount === 0) {
        showToast("No messages to capture");
        return;
      }
      try {
        const settings = useSettingsStore.getState();
        const result = await captureScreenshot(
          chatContentRef.current,
          {
            quality: settings.captureQuality,
            format: settings.captureFormat,
            saveServer: settings.captureSaveServer,
            copyClipboard: settings.captureCopyClipboard,
          },
          conv.title,
        );
        setFlashKey((k) => k + 1);
        const toastByStatus: Record<typeof result.clipboard, string> = {
          copied: "Screenshot saved and copied to clipboard",
          skipped: "Screenshot saved",
          failed: "Screenshot saved (clipboard copy failed)",
        };
        showToast(toastByStatus[result.clipboard]);
        const ui = useUIStore.getState();
        if (result.savedServer && result.entry) {
          if (settings.isTabVisible("screenshots")) {
            ui.setActiveRightTab("screenshots");
          }
          ui.signalScreenshotsRefresh();
          ui.highlightScreenshot(result.entry.id);
        }
      } catch {
        showToast("Failed to capture screenshot");
      }
    },
    [showToast, chatContentRef, setFlashKey],
  );

  // --- Tab context menu: debug dump (saves to server/dumps/ + appears in Downloads tab) ---
  const handleTabDump = useCallback(
    async (convId: string) => {
      try {
        // Phase D2: load body for non-active conv (the tab menu can fire on
        // any conv). The active conv is already loaded.
        const body = getBody(convId) ?? (await loadBody(convId));
        const res = await apiFetch(`/api/chat/${convId}/debug-dump`, {
          method: "POST",
          body: JSON.stringify({ messages: body }),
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
        // /capture opens the screenshot/record overlay. The overlay itself
        // runs the capture/recording so the clipboard write happens inside
        // a fresh user-activation (tile click) — keeping the gesture chain
        // intact even though we route through an intermediate UI.
        if (parsed.command === "/capture") {
          useUIStore.getState().openCaptureOverlay();
          return;
        }

        if (parsed.command === "/resources") {
          useUIStore.getState().toggleResources();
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
            messageCount: 0,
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
          messageCount: 0,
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
      handleTabDump,
      showToast,
    ],
  );

  return { handleSend, handleTabScreenshot, handleTabDump };
}
