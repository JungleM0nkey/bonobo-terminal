import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChatErrorBoundary } from "../../chat/ChatErrorBoundary";
import { ChatInput } from "../../chat/input/ChatInput";
import type { ChatInputHandle } from "../../chat/input/ChatInput";
import { ChatMessages } from "../../chat/messages/ChatMessages";
import { ChatTabBar } from "../../chat/sidebar/ChatTabBar";
import { useConversationStore } from "../../../stores/conversationStore.js";
import { useUIStore } from "../../../stores/uiStore.js";
import { useSettingsStore } from "../../../stores/settingsStore.js";
import { useToolStore } from "../../../stores/toolStore.js";
import { useChat } from "../../../hooks/chat/useChat";
import { useToolApproval } from "../../../hooks/chat/useToolApproval";
import { useChatActions } from "../../../hooks/chat/useChatActions";
import { useDragDrop } from "@bonobo/ui";
import { SudoPrompt } from "../../chat/blocks/SudoPrompt";
import { ResourcesOverlay } from "../../chat/ResourcesOverlay";
import { extractTextContent } from "@bonobo/ui";
import { ChatBackdrop } from "./ChatBackdrop";
import { ScreenshotFlash } from "./ScreenshotFlash";
import { ChatToast } from "./ChatToast";
import { useChatToast } from "./useChatToast";
import classes from "./ChatPanel.module.css";

export function ChatPanel() {
  const activeConversationId = useConversationStore((s) => s.activeConversationId);
  const conversations = useConversationStore((s) => s.conversations);
  const streamingConversations = useUIStore((s) => s.streamingConversations);
  const llamaStatus = useUIStore((s) => s.llamaStatus);
  const presetIsRemote = useUIStore((s) => s.presetIsRemote);
  const presetLabel = useSettingsStore((s) => s.presetLabel);
  const modelReady = presetIsRemote || llamaStatus === "running";
  const isStreaming = activeConversationId ? streamingConversations.has(activeConversationId) : false;
  const { regenerate, stopStreaming } = useChat();

  const handleStop = useCallback(() => {
    if (activeConversationId) stopStreaming(activeConversationId);
  }, [activeConversationId, stopStreaming]);

  const handleRegenerate = useCallback(() => {
    if (activeConversationId) regenerate(activeConversationId);
  }, [activeConversationId, regenerate]);

  const activeConversation = activeConversationId
    ? conversations.get(activeConversationId)
    : null;

  const messages = activeConversation?.messages ?? [];

  // Last 5 user messages for shell-style input history.
  const inputHistory = useMemo(() => {
    const userMsgs: string[] = [];
    for (let i = messages.length - 1; i >= 0 && userMsgs.length < 5; i--) {
      const msg = messages[i];
      if (msg.role === "user" && typeof msg.content === "string") {
        userMsgs.push(msg.content);
      }
    }
    return userMsgs.reverse();
  }, [messages]);

  // Extract last assistant message for input bar actions (copy/download/regen).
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

  const pendingApprovals = useToolStore((s) => s.pendingApprovals);
  const { approve, deny, approveAllRemaining } = useToolApproval(activeConversationId);

  // Convert pending approvals to inline format for ChatMessages.
  const inlineApprovals = useMemo(() => {
    if (pendingApprovals.size === 0) return undefined;
    return Array.from(pendingApprovals.values()).map(({ toolCall }) => ({
      toolCall: {
        id: toolCall.id,
        name: toolCall.name,
        arguments: toolCall.arguments,
        status: "pending" as const,
        riskTier: toolCall.riskTier,
        approvalIndex: toolCall.approvalIndex,
        approvalTotal: toolCall.approvalTotal,
        // Chain-approval extension fields (Task 13)
        plan: toolCall.plan,
        dynamicWarning: toolCall.dynamicWarning,
        chainContext: toolCall.chainContext,
        allowApproveAllRemaining: toolCall.allowApproveAllRemaining,
        // Human-friendly tool label from JSON catalog (P2 §4.7.1) — drives
        // displayLabel() in ChatMessage's approval card. Without this passthrough
        // the entire title-rendering feature is silently dead at runtime.
        displayName: toolCall.displayName,
      },
      onApprove: approve,
      onDeny: deny,
      onApproveAllRemaining: approveAllRemaining,
    }));
  }, [pendingApprovals, approve, deny, approveAllRemaining]);

  const { toast, visible: toastVisible, showToast } = useChatToast();

  // Screenshot content ref + flash trigger.
  const chatContentRef = useRef<HTMLDivElement>(null);
  const [flashKey, setFlashKey] = useState(0);

  const { handleSend, handleTabScreenshot, handleTabDump } = useChatActions({
    showToast,
    chatContentRef,
    setFlashKey,
  });

  // Listen for global screenshot shortcut (Ctrl+Shift+S / Cmd+Shift+S).
  useEffect(() => {
    function handleGlobalScreenshot() {
      const convId = useConversationStore.getState().activeConversationId;
      if (convId) void handleTabScreenshot(convId);
    }
    window.addEventListener("bonobo:screenshot", handleGlobalScreenshot);
    return () => window.removeEventListener("bonobo:screenshot", handleGlobalScreenshot);
  }, [handleTabScreenshot]);

  const chatInputRef = useRef<ChatInputHandle>(null);
  const onFileDrop = useCallback(
    (file: File) => chatInputRef.current?.attachFile(file),
    [],
  );
  const { isDragging, dragHandlers } = useDragDrop(onFileDrop);

  return (
    <div className={classes.root}>
      <ChatTabBar onScreenshot={handleTabScreenshot} onDump={handleTabDump} />
      <div
        className={classes.chatArea}
        data-dragging={isDragging || undefined}
        {...dragHandlers}
      >
        <ChatBackdrop />
        <ScreenshotFlash flashKey={flashKey} />
        {toast && <ChatToast text={toast} visible={toastVisible} />}
        <ResourcesOverlay />
        <div className={classes.messages}>
          <ChatErrorBoundary>
            <ChatMessages
              messages={messages}
              streamingMessageId={isStreaming ? messages[messages.length - 1]?.id : null}
              model={presetLabel}
              modelIsRemote={presetIsRemote}
              pendingApprovals={inlineApprovals}
              contentRef={chatContentRef}
              conversationId={activeConversationId ?? undefined}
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
            onStop={isStreaming ? handleStop : undefined}
            isStreaming={isStreaming}
            history={inputHistory}
            lastAssistantText={lastAssistantText}
            lastAssistantTimestamp={lastAssistantMessage?.timestamp}
            onRegenerate={activeConversationId && !isStreaming && modelReady ? handleRegenerate : undefined}
          />
        </div>
      </div>
    </div>
  );
}
