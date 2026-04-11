import { ActionIcon, Button, Menu, NavLink, ScrollArea, Stack, Text, TextInput } from "@mantine/core";
import { IconDots, IconDownload, IconFileText, IconSearch, IconTrash, IconTrashX } from "@tabler/icons-react";
import { useState, useMemo, useEffect } from "react";
import type { ChatSidebarItem } from "../../types";
import { formatRelativeTime } from "../../utils";

const DEFAULT_SEARCH_DEBOUNCE_MS = 300;
const DEFAULT_CONFIRM_RESET_MS = 3000;

export interface ChatSidebarProps {
  conversations: ChatSidebarItem[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onClearAll: () => void;
  onExportJSON?: (id: string) => void;
  onExportMarkdown?: (id: string) => void;
  /** External search filter — parent handles debounce and full-text filtering. */
  onSearchChange?: (query: string) => void;
  searchDebounceMs?: number;
  confirmResetMs?: number;
}

export function ChatSidebar({
  conversations,
  activeId,
  onSelect,
  onDelete,
  onClearAll,
  onExportJSON,
  onExportMarkdown,
  onSearchChange,
  searchDebounceMs = DEFAULT_SEARCH_DEBOUNCE_MS,
  confirmResetMs = DEFAULT_CONFIRM_RESET_MS,
}: ChatSidebarProps) {
  const [search, setSearch] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const [debouncedSearch, setDebouncedSearch] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), searchDebounceMs);
    return () => clearTimeout(timer);
  }, [search, searchDebounceMs]);

  // Notify parent of debounced search for external filtering
  useEffect(() => {
    onSearchChange?.(debouncedSearch);
  }, [debouncedSearch, onSearchChange]);

  // Title-based filtering — only if no external handler (otherwise parent pre-filters)
  const filtered = useMemo(() => {
    if (onSearchChange || !debouncedSearch) return conversations;
    const lower = debouncedSearch.toLowerCase();
    return conversations.filter((c) => c.title.toLowerCase().includes(lower));
  }, [conversations, debouncedSearch, onSearchChange]);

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
              description={`${conv.messageCount} messages · ${formatRelativeTime(conv.updatedAt)}`}
              active={conv.id === activeId}
              onClick={() => onSelect(conv.id)}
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
                    {onExportJSON && (
                      <Menu.Item
                        leftSection={<IconDownload size={14} />}
                        onClick={(e) => {
                          e.stopPropagation();
                          onExportJSON(conv.id);
                        }}
                      >
                        Export JSON
                      </Menu.Item>
                    )}
                    {onExportMarkdown && (
                      <Menu.Item
                        leftSection={<IconFileText size={14} />}
                        onClick={(e) => {
                          e.stopPropagation();
                          onExportMarkdown(conv.id);
                        }}
                      >
                        Export Markdown
                      </Menu.Item>
                    )}
                    {(onExportJSON || onExportMarkdown) && <Menu.Divider />}
                    <Menu.Item
                      color="red"
                      leftSection={<IconTrash size={14} />}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDelete(conv.id);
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
              onClearAll();
              setConfirmClear(false);
            } else {
              setConfirmClear(true);
              setTimeout(() => setConfirmClear(false), confirmResetMs);
            }
          }}
        >
          {confirmClear ? "Click again to confirm" : "Clear all chats"}
        </Button>
      )}
    </Stack>
  );
}
