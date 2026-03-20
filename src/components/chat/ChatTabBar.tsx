import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ActionIcon, Tooltip } from "@mantine/core";
import {
  IconBug,
  IconCamera,
  IconDownload,
  IconFileText,
  IconPlus,
  IconTrash,
  IconX,
} from "@tabler/icons-react";
import { useConversations } from "../../hooks/useConversations";
import { useAppStore } from "../../stores/appStore";
import { exportAsJSON, exportAsMarkdown } from "../../services/exportService";
import type { Conversation } from "../../types/chat";
import classes from "./ChatTabBar.module.css";

/** A single menu row with click-flash feedback. */
function MenuAction({
  icon,
  label,
  color,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  color?: string;
  onClick: () => void;
}) {
  const [flash, setFlash] = useState(false);

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    setFlash(true);
    onClick();
    // Reset flash after animation completes
    setTimeout(() => setFlash(false), 300);
  };

  return (
    <button
      type="button"
      className={classes.menuItem}
      data-flash={flash || undefined}
      style={color ? { color } : undefined}
      onClick={handleClick}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function ConversationTab({
  conv,
  isActive,
  isStreaming,
  activeTabRef,
  onSelect,
  onClose,
  onDelete,
  onScreenshot,
  onDump,
}: {
  conv: Conversation;
  isActive: boolean;
  isStreaming: boolean;
  activeTabRef: React.RefObject<HTMLButtonElement | null>;
  onSelect: (id: string) => void;
  onClose: (e: React.MouseEvent, id: string) => void;
  onDelete: (id: string) => void;
  onScreenshot?: (id: string) => void;
  onDump?: (id: string) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const tabRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuPos, setMenuPos] = useState({ top: 0, left: 0 });

  // Calculate position when menu opens
  useEffect(() => {
    if (!menuOpen || !tabRef.current) return;
    const rect = tabRef.current.getBoundingClientRect();
    setMenuPos({ top: rect.bottom, left: rect.left });
  }, [menuOpen]);

  // Close on outside click
  useEffect(() => {
    if (!menuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        tabRef.current && !tabRef.current.contains(target) &&
        menuRef.current && !menuRef.current.contains(target)
      ) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside, true);
    return () => document.removeEventListener("mousedown", handleClickOutside, true);
  }, [menuOpen]);

  // Close on Escape
  useEffect(() => {
    if (!menuOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [menuOpen]);

  // Merge refs for the active tab
  const setTabRef = useCallback((el: HTMLButtonElement | null) => {
    (tabRef as React.MutableRefObject<HTMLButtonElement | null>).current = el;
    if (isActive && activeTabRef) {
      (activeTabRef as React.MutableRefObject<HTMLButtonElement | null>).current = el;
    }
  }, [isActive, activeTabRef]);

  return (
    <div className={classes.tabWrapper} data-menu-open={menuOpen || undefined}>
      <button
        ref={setTabRef}
        type="button"
        className={classes.tab}
        data-active={isActive || undefined}
        onClick={() => onSelect(conv.id)}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenuOpen((v) => !v);
        }}
        title={conv.title}
      >
        {isStreaming && <span className={classes.streamDot} />}
        <span className={classes.tabTitle}>{conv.title}</span>
        <span
          className={classes.tabClose}
          onClick={(e) => onClose(e, conv.id)}
          role="button"
          tabIndex={-1}
        >
          <IconX size={10} />
        </span>
      </button>

      {menuOpen && createPortal(
        <div
          ref={menuRef}
          className={classes.contextMenu}
          style={{ top: menuPos.top, left: menuPos.left }}
        >
          <MenuAction
            icon={<IconCamera size={13} />}
            label="Screenshot"
            onClick={() => { onScreenshot?.(conv.id); setMenuOpen(false); }}
          />
          <MenuAction
            icon={<IconBug size={13} />}
            label="Dump"
            onClick={() => { onDump?.(conv.id); setMenuOpen(false); }}
          />
          <div className={classes.menuDivider} />
          <MenuAction
            icon={<IconDownload size={13} />}
            label="Export JSON"
            onClick={() => { exportAsJSON(conv); setMenuOpen(false); }}
          />
          <MenuAction
            icon={<IconFileText size={13} />}
            label="Export Markdown"
            onClick={() => { exportAsMarkdown(conv); setMenuOpen(false); }}
          />
          <div className={classes.menuDivider} />
          <MenuAction
            icon={<IconTrash size={13} />}
            label="Delete"
            color="var(--mantine-color-red-6)"
            onClick={() => { onDelete(conv.id); setMenuOpen(false); }}
          />
        </div>,
        document.body,
      )}
    </div>
  );
}

export function ChatTabBar({
  onScreenshot,
  onDump,
}: {
  onScreenshot?: (convId: string) => void;
  onDump?: (convId: string) => void;
} = {}) {
  const {
    conversations,
    activeConversationId,
    setActiveConversation,
    createConversation,
    deleteConversation,
  } = useConversations();
  const streamingConversations = useAppStore((s) => s.streamingConversations);
  const activeTabRef = useRef<HTMLButtonElement>(null);

  // Scroll active tab into view when it changes
  useEffect(() => {
    activeTabRef.current?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: "smooth",
    });
  }, [activeConversationId]);

  const handleNew = useCallback(() => {
    createConversation();
  }, [createConversation]);

  const handleClose = useCallback(
    (e: React.MouseEvent, id: string) => {
      e.stopPropagation();
      deleteConversation(id);
    },
    [deleteConversation],
  );

  return (
    <div className={classes.bar}>
      <div className={classes.tabs}>
        {conversations.map((conv) => (
          <ConversationTab
            key={conv.id}
            conv={conv}
            isActive={conv.id === activeConversationId}
            isStreaming={streamingConversations.has(conv.id)}
            activeTabRef={activeTabRef}
            onSelect={setActiveConversation}
            onClose={handleClose}
            onDelete={deleteConversation}
            onScreenshot={onScreenshot}
            onDump={onDump}
          />
        ))}
      </div>
      <Tooltip label="New chat" position="bottom">
        <ActionIcon
          variant="subtle"
          size="sm"
          aria-label="New chat"
          className={classes.newBtn}
          onClick={handleNew}
        >
          <IconPlus size={14} stroke={1.5} />
        </ActionIcon>
      </Tooltip>
    </div>
  );
}
