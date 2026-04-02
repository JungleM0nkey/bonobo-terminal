import { ActionIcon, Button, Menu, NavLink, ScrollArea, Stack, Text, TextInput } from "@mantine/core";
import { IconDots, IconDownload, IconFileText, IconSearch, IconTrash, IconTrashX } from "@tabler/icons-react";
import { useState, useMemo, useEffect } from "react";
import { useConversations } from "../../hooks/useConversations";
import { useUIStore } from "../../stores/uiStore.js";
import { exportAsJSON, exportAsMarkdown } from "../../services/exportService";
import { SEARCH_DEBOUNCE_MS, CONFIRM_RESET_MS } from "../../config/timing";

function formatRelativeTime(timestamp: number): string {
  const now = Date.now();
  const diff = now - timestamp;
  const seconds = Math.floor(diff / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function ChatSidebar() {
  const {
    conversations,
    activeConversationId,
    setActiveConversation,
    deleteConversation,
    clearAllConversations,
  } = useConversations();
  const toggleSidebar = useUIStore((s) => s.toggleSidebar);
  const [search, setSearch] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const [debouncedSearch, setDebouncedSearch] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  const filtered = useMemo(() => {
    const lowerSearch = debouncedSearch.toLowerCase();
    if (!debouncedSearch) return conversations;
    return conversations.filter(
      (c) =>
        c.title.toLowerCase().includes(lowerSearch) ||
        c.messages.some((m) => {
          const text = typeof m.content === "string" ? m.content : null;
          return text?.toLowerCase().includes(lowerSearch);
        })
    );
  }, [conversations, debouncedSearch]);

  const handleSelect = (id: string) => {
    setActiveConversation(id);
    toggleSidebar();
  };

  return (
    <Stack gap={0} h="100%">
      <TextInput
        placeholder="Search chats..."
        leftSection={<IconSearch size={14} />}
        size="sm"
        mb="sm"
        value={search}
        onChange={(e) => setSearch(e.currentTarget.value)}
      />

      <ScrollArea style={{ flex: 1 }} type="auto">
        {filtered.length === 0 ? (
          <Text c="dimmed" size="xs" ta="center" p="md">
            No conversations yet.
          </Text>
        ) : (
          filtered.map((conv) => (
            <NavLink
              key={conv.id}
              label={conv.title}
              description={`${conv.messages.length} messages · ${formatRelativeTime(conv.updatedAt)}`}
              active={conv.id === activeConversationId}
              onClick={() => handleSelect(conv.id)}
              rightSection={
                <Menu position="right-start" withinPortal>
                  <Menu.Target>
                    <ActionIcon
                      size="xs"
                      variant="subtle"
                      onClick={(e) => e.stopPropagation()}
                      aria-label="Conversation actions"
                    >
                      <IconDots size={12} />
                    </ActionIcon>
                  </Menu.Target>
                  <Menu.Dropdown>
                    <Menu.Item
                      leftSection={<IconDownload size={14} />}
                      onClick={(e) => {
                        e.stopPropagation();
                        exportAsJSON(conv);
                      }}
                    >
                      Export JSON
                    </Menu.Item>
                    <Menu.Item
                      leftSection={<IconFileText size={14} />}
                      onClick={(e) => {
                        e.stopPropagation();
                        exportAsMarkdown(conv);
                      }}
                    >
                      Export Markdown
                    </Menu.Item>
                    <Menu.Divider />
                    <Menu.Item
                      color="red"
                      leftSection={<IconTrash size={14} />}
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteConversation(conv.id);
                      }}
                    >
                      Delete
                    </Menu.Item>
                  </Menu.Dropdown>
                </Menu>
              }
            />
          ))
        )}
      </ScrollArea>

      {conversations.length > 0 && (
        <Button
          size="xs"
          variant="subtle"
          color={confirmClear ? "red" : "gray"}
          leftSection={<IconTrashX size={14} />}
          mt="xs"
          onClick={() => {
            if (confirmClear) {
              clearAllConversations();
              setConfirmClear(false);
            } else {
              setConfirmClear(true);
              setTimeout(() => setConfirmClear(false), CONFIRM_RESET_MS);
            }
          }}
        >
          {confirmClear ? "Click again to confirm" : "Clear all chats"}
        </Button>
      )}
    </Stack>
  );
}
