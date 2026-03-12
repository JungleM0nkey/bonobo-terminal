import { useRef, useEffect, useCallback } from "react";
import { Stack, ScrollArea } from "@mantine/core";
import { ChatMessage } from "./ChatMessage";
import type { ChatMessage as ChatMessageType, InlineToolCall } from "../../types/chat";
import type { RiskTier } from "../../types/tools";

interface PendingApprovalEntry {
  toolCall: InlineToolCall & { riskTier?: RiskTier };
  onApprove: (id: string) => void;
  onDeny: (id: string) => void;
}

interface ChatMessagesProps {
  messages: ChatMessageType[];
  streamingMessageId?: string | null;
  model?: string;
  onRegenerate?: () => void;
  pendingApprovals?: PendingApprovalEntry[];
}

export function ChatMessages({ messages, streamingMessageId, model, onRegenerate, pendingApprovals }: ChatMessagesProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const userScrolledUp = useRef(false);

  const handleScroll = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const distanceFromBottom = vp.scrollHeight - vp.scrollTop - vp.clientHeight;
    userScrolledUp.current = distanceFromBottom > 100;
  }, []);

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || userScrolledUp.current) return;
    vp.scrollTo({ top: vp.scrollHeight, behavior: streamingMessageId ? "instant" : "smooth" });
  }, [messages.length, messages[messages.length - 1]?.content, messages[messages.length - 1]?.inlineToolCalls, streamingMessageId]);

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
      <Stack gap={0}>
        {messages.map((msg) => (
          <ChatMessage
            key={msg.id}
            message={msg}
            isStreaming={msg.id === streamingMessageId}
            model={model}
            onRegenerate={msg.id === lastAssistantId ? onRegenerate : undefined}
            pendingApprovals={msg.id === lastAssistantId ? pendingApprovals : undefined}
          />
        ))}
      </Stack>
    </ScrollArea>
  );
}
