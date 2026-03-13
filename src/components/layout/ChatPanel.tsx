import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChatErrorBoundary } from "../chat/ChatErrorBoundary";
import { ChatInput } from "../chat/ChatInput";
import type { ChatInputHandle } from "../chat/ChatInput";
import { ChatMessages } from "../chat/ChatMessages";
import { useAppStore } from "../../stores/appStore";
import { useChat } from "../../hooks/useChat";
import { storageService } from "../../services/storageService";
import { apiFetch } from "../../services/api";
import { useToolApproval } from "../../hooks/useToolApproval";
import { SudoPrompt } from "../chat/SudoPrompt";
import { parseSlashCommand, executeSlashCommand } from "../../services/slashCommands";
import { captureScreenshot } from "../../services/screenshotService";
import { ResourcesOverlay } from "../chat/ResourcesOverlay";
import { extractTextContent } from "../../utils/content";
import { TOAST_DURATION_MS, TOAST_FADE_MS } from "../../config/timing";
import type { ChatMessage } from "../../types/chat";
import logoSrc from "../../assets/logo_no_bg.png";
import classes from "./ChatPanel.module.css";

export function ChatPanel() {
  const activeConversationId = useAppStore((s) => s.activeConversationId);
  const conversations = useAppStore((s) => s.conversations);
  const streamingConversations = useAppStore((s) => s.streamingConversations);
  const isStreaming = activeConversationId ? streamingConversations.has(activeConversationId) : false;
  const { sendMessage, regenerate, stopStreaming } = useChat();

  const activeConversation = activeConversationId
    ? conversations.get(activeConversationId)
    : null;

  const messages = activeConversation?.messages ?? [];

  // Last 5 user messages for shell-style input history
  const inputHistory = useMemo(() => {
    const userMsgs: string[] = [];
    for (let i = messages.length - 1; i >= 0 && userMsgs.length < 5; i--) {
      const msg = messages[i];
      if (msg.role === "user" && typeof msg.content === "string") {
        userMsgs.push(msg.content);
      }
    }
    return userMsgs.reverse(); // oldest first, newest last
  }, [messages]);

  // Extract last assistant message for input bar actions (copy/download/regen)
  const lastAssistantMessage = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "assistant" && messages[i].content) return messages[i];
    }
    return null;
  }, [messages]);

  const lastAssistantText = useMemo(() => {
    if (!lastAssistantMessage?.content) return null;
    if (typeof lastAssistantMessage.content === "string") return lastAssistantMessage.content;
    return extractTextContent(lastAssistantMessage.content) || null;
  }, [lastAssistantMessage]);

  const pendingApprovals = useAppStore((s) => s.pendingApprovals);
  const { approve, deny } = useToolApproval(activeConversationId);

  // Convert pending approvals to inline format for ChatMessages
  const inlineApprovals = useMemo(() => {
    if (pendingApprovals.size === 0) return undefined;
    return Array.from(pendingApprovals.values()).map(({ toolCall }) => ({
      toolCall: {
        id: toolCall.id,
        name: toolCall.name,
        arguments: toolCall.arguments,
        status: "pending" as const,
        riskTier: toolCall.riskTier,
      },
      onApprove: approve,
      onDeny: deny,
    }));
  }, [pendingApprovals, approve, deny]);

  // --- Toast state ---
  const [toast, setToast] = useState<string | null>(null);
  const [toastVisible, setToastVisible] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const showToast = useCallback((text: string) => {
    clearTimeout(toastTimer.current);
    setToast(text);
    setToastVisible(true);
    toastTimer.current = setTimeout(() => {
      setToastVisible(false);
      // Remove from DOM after fade-out transition
      setTimeout(() => setToast(null), TOAST_FADE_MS);
    }, TOAST_DURATION_MS);
  }, []);

  useEffect(() => () => clearTimeout(toastTimer.current), []);

  // --- Screenshot content ref + flash ---
  const chatContentRef = useRef<HTMLDivElement>(null);
  const [flashKey, setFlashKey] = useState(0);

  // --- Drag-and-drop state ---
  const chatInputRef = useRef<ChatInputHandle>(null);
  const [isDragging, setIsDragging] = useState(false);
  const dragCounter = useRef(0);

  const handleDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current++;
    if (e.dataTransfer.types.includes("Files")) {
      setIsDragging(true);
    }
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current--;
    if (dragCounter.current === 0) {
      setIsDragging(false);
    }
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragCounter.current = 0;
      setIsDragging(false);

      const file = e.dataTransfer.files[0];
      if (!file) return;

      chatInputRef.current?.attachFile(file);
    },
    []
  );

  /** Add a system notification message to the active conversation. */
  const addSystemMessage = useCallback((conversationId: string, text: string) => {
    const msg: ChatMessage = {
      id: crypto.randomUUID(),
      role: "system",
      content: text,
      timestamp: Date.now(),
    };
    useAppStore.getState().addMessage(conversationId, msg);
    storageService.saveMessage(conversationId, msg);
  }, []);

  const handleSend = useCallback(async (message: string, file?: File) => {
    const state = useAppStore.getState();

    // --- Slash command interception ---
    const parsed = parseSlashCommand(message);
    if (parsed) {
      // /screenshot needs DOM access — handle before executeSlashCommand
      // to avoid an unnecessary async gap (Clipboard API needs user activation)
      if (parsed.command === "/screenshot") {
        const conv = state.activeConversationId
          ? state.conversations.get(state.activeConversationId)
          : null;
        if (!chatContentRef.current || !conv || conv.messages.length === 0) {
          showToast("No messages to capture");
          return;
        }
        try {
          await captureScreenshot(chatContentRef.current);
          setFlashKey((k) => k + 1);
          showToast("Screenshot saved and copied to clipboard");
        } catch {
          showToast("Failed to capture screenshot");
        }
        return;
      }

      if (parsed.command === "/resources") {
        useAppStore.getState().toggleResources();
        return;
      }

      const result = await executeSlashCommand(parsed.command, parsed.args, state.activeConversationId);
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
      }

      addSystemMessage(convId, result.systemMessage);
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
  }, [sendMessage, addSystemMessage]);

  return (
    <div className={classes.root}>
      <div className={classes.backdrop}>
        <img src={logoSrc} alt="" className={classes.backdropLogo} />
        <div className={classes.backdropTitle}>
          <span>Bonobo</span>
          <span>Terminal</span>
        </div>
      </div>
      <div
        className={classes.chatArea}
        data-dragging={isDragging || undefined}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
      >
        {flashKey > 0 && (
          <div
            key={flashKey}
            className={classes.screenshotFlash}
            data-screenshot-hide
            onAnimationEnd={(e) => e.currentTarget.remove()}
          />
        )}
        {toast && (
          <div className={classes.toast} data-visible={toastVisible || undefined}>
            {toast.replace(/\*\*/g, "")}
          </div>
        )}
        <ResourcesOverlay />
        <div className={classes.messages}>
          <ChatErrorBoundary>
            <ChatMessages
              messages={messages}
              streamingMessageId={isStreaming ? messages[messages.length - 1]?.id : null}
              model={activeConversation?.model}
              pendingApprovals={inlineApprovals}
              contentRef={chatContentRef}
            />
          </ChatErrorBoundary>
        </div>
        <div style={{ padding: "0 16px" }}>
          <SudoPrompt />
        </div>
        <div className={classes.input}>
          <ChatInput
            ref={chatInputRef}
            onSend={handleSend}
            onStop={activeConversationId ? () => stopStreaming(activeConversationId) : undefined}
            isStreaming={isStreaming}
            history={inputHistory}
            lastAssistantText={lastAssistantText}
            lastAssistantTimestamp={lastAssistantMessage?.timestamp}
            onRegenerate={activeConversationId && !isStreaming ? () => regenerate(activeConversationId) : undefined}
          />
        </div>
      </div>
    </div>
  );
}
