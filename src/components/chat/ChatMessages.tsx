import { useRef, useEffect, useCallback, type Ref } from "react";
import { Stack, ScrollArea } from "@mantine/core";
import { ChatMessage } from "./ChatMessage";
import type { ChatMessage as ChatMessageType, InlineToolCall } from "../../types/chat";
import type { RiskTier } from "../../types/tools";
import { useAppStore } from "../../stores/appStore";

interface PendingApprovalEntry {
  toolCall: InlineToolCall & { riskTier?: RiskTier; approvalIndex?: number; approvalTotal?: number };
  onApprove: (id: string) => void;
  onDeny: (id: string) => void;
}

interface ChatMessagesProps {
  messages: ChatMessageType[];
  streamingMessageId?: string | null;
  model?: string;
  pendingApprovals?: PendingApprovalEntry[];
  /** Ref to the inner content container (for screenshot capture) */
  contentRef?: Ref<HTMLDivElement>;
}

export function ChatMessages({ messages, streamingMessageId, model, pendingApprovals, contentRef }: ChatMessagesProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const userScrolledUp = useRef(false);

  const handleScroll = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const distanceFromBottom = vp.scrollHeight - vp.scrollTop - vp.clientHeight;
    userScrolledUp.current = distanceFromBottom > 100;
  }, []);

  const approvalCount = pendingApprovals?.length ?? 0;

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    // Force-scroll when new approvals arrive (user needs to see them)
    if (approvalCount > 0) {
      userScrolledUp.current = false;
    }
    if (userScrolledUp.current) return;
    vp.scrollTo({ top: vp.scrollHeight, behavior: streamingMessageId ? "instant" : "smooth" });
  }, [messages.length, messages[messages.length - 1]?.content, messages[messages.length - 1]?.inlineToolCalls?.length, streamingMessageId, approvalCount]);

  // Listen for scroll-to-message signals from the 3D memory graph (via store)
  const scrollToMessageIndex = useAppStore((s) => s.scrollToMessageIndex);
  const clearScrollToMessage = useAppStore((s) => s.clearScrollToMessage);
  useEffect(() => {
    if (scrollToMessageIndex == null) return;
    const index = scrollToMessageIndex;
    clearScrollToMessage();
    const vp = viewportRef.current;
    if (!vp || index < 0 || index >= messages.length) return;
    // Find the message element by its position in the stack
    const children = vp.querySelectorAll("[data-message-index]");
    const target = children[index] as HTMLElement | undefined;
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      // Brief highlight effect
      target.style.outline = "1px solid rgba(59,130,246,0.5)";
      target.style.outlineOffset = "-1px";
      setTimeout(() => {
        target.style.outline = "";
        target.style.outlineOffset = "";
      }, 2000);
    }
  }, [scrollToMessageIndex, clearScrollToMessage, messages.length]);

  if (messages.length === 0) {
    return <div style={{ height: "100%" }} />;
  }

  // Only show regenerate on the last assistant message
  let lastAssistantId: string | null = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "assistant") {
      lastAssistantId = messages[i].id;
      break;
    }
  }

  return (
    <ScrollArea h="100%" viewportRef={viewportRef} type="auto" onScrollPositionChange={handleScroll}>
      <Stack gap={0} ref={contentRef}>
        {messages.map((msg, idx) => (
          <div key={msg.id} data-message-index={idx}>
            <ChatMessage
              message={msg}
              isStreaming={msg.id === streamingMessageId}
              model={model}
              pendingApprovals={msg.id === lastAssistantId ? pendingApprovals : undefined}
            />
          </div>
        ))}
      </Stack>
    </ScrollArea>
  );
}
