import { useMemo } from "react";
import { ChatSidebar as BaseChatSidebar } from "@bonobo/ui";
import type { ChatSidebarItem } from "@bonobo/ui";
import { useConversations } from "../../../hooks/chat/useConversations";
import { useUIStore } from "../../../stores/uiStore.js";
import { exportAsJSON, exportAsMarkdown } from "../../../services/exportService";
import { loadBody } from "../../../services/conversationBodies";
import { SEARCH_DEBOUNCE_MS, CONFIRM_RESET_MS } from "../../../config/timing";

export function ChatSidebar() {
  const {
    conversations,
    activeConversationId,
    setActiveConversation,
    deleteConversation,
    clearAllConversations,
  } = useConversations();
  const toggleSidebar = useUIStore((s) => s.toggleSidebar);

  const items: ChatSidebarItem[] = useMemo(
    () =>
      conversations.map((c) => ({
        id: c.id,
        title: c.title,
        messageCount: c.messageCount,
        updatedAt: c.updatedAt,
      })),
    [conversations],
  );

  const convMap = useMemo(
    () => new Map(conversations.map((c) => [c.id, c])),
    [conversations],
  );

  const handleSelect = (id: string) => {
    setActiveConversation(id);
    toggleSidebar();
  };

  return (
    <BaseChatSidebar
      conversations={items}
      activeId={activeConversationId}
      onSelect={handleSelect}
      onDelete={deleteConversation}
      onClearAll={clearAllConversations}
      onExportJSON={async (id) => {
        const conv = convMap.get(id);
        if (!conv) return;
        // Phase D2: load body for non-active conv before export.
        const messages = await loadBody(id);
        exportAsJSON(conv, messages);
      }}
      onExportMarkdown={async (id) => {
        const conv = convMap.get(id);
        if (!conv) return;
        const messages = await loadBody(id);
        exportAsMarkdown(conv, messages);
      }}
      searchDebounceMs={SEARCH_DEBOUNCE_MS}
      confirmResetMs={CONFIRM_RESET_MS}
    />
  );
}
