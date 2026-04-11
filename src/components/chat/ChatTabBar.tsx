import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ActionIcon, Tooltip } from "@mantine/core";
import {
  IconBug,
  IconCamera,
  IconChevronRight,
  IconDownload,
  IconFileText,
  IconFolderPlus,
  IconPencil,
  IconPlus,
  IconTrash,
  IconTrashX,
  IconX,
} from "@tabler/icons-react";
import { useConversations } from "../../hooks/useConversations";
import { useUIStore } from "../../stores/uiStore.js";
import { ModalPortal } from "@bonobo/ui";
import { exportAsJSON, exportAsMarkdown } from "../../services/exportService";
import { AddToProjectMenu } from "./AddToProjectMenu";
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
  onRename,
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
  onRename: (id: string, title: string) => void;
  onScreenshot?: (id: string) => void;
  onDump?: (id: string) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState("");
  const editInputRef = useRef<HTMLInputElement>(null);
  const tabRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const projectItemRef = useRef<HTMLButtonElement>(null);
  const [menuPos, setMenuPos] = useState({ top: 0, left: 0 });
  const [projectMenuPos, setProjectMenuPos] = useState({ top: 0, left: 0 });

  // Calculate position when menu opens
  useEffect(() => {
    if (!menuOpen || !tabRef.current) return;
    const rect = tabRef.current.getBoundingClientRect();
    setMenuPos({ top: rect.bottom, left: rect.left });
  }, [menuOpen]);

  // Close on outside click — skip when project submenu is open (it owns its clicks)
  useEffect(() => {
    if (!menuOpen || projectMenuOpen) return;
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
  }, [menuOpen, projectMenuOpen]);

  // Close on Escape — skip when project submenu is open (it owns Escape)
  useEffect(() => {
    if (!menuOpen || projectMenuOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [menuOpen, projectMenuOpen]);

  // Merge refs for the active tab
  const setTabRef = useCallback((el: HTMLButtonElement | null) => {
    (tabRef as React.MutableRefObject<HTMLButtonElement | null>).current = el;
    if (isActive && activeTabRef) {
      (activeTabRef as React.MutableRefObject<HTMLButtonElement | null>).current = el;
    }
  }, [isActive, activeTabRef]);

  const startRename = useCallback(() => {
    setEditValue(conv.title);
    setEditing(true);
    // Focus after React renders the input
    requestAnimationFrame(() => editInputRef.current?.select());
  }, [conv.title]);

  const commitRename = useCallback(() => {
    const trimmed = editValue.trim();
    if (trimmed && trimmed !== conv.title) {
      onRename(conv.id, trimmed);
    }
    setEditing(false);
  }, [editValue, conv.id, conv.title, onRename]);

  const cancelRename = useCallback(() => {
    setEditing(false);
  }, []);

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
        {editing ? (
          <input
            ref={editInputRef}
            className={classes.renameInput}
            value={editValue}
            onChange={(e) => setEditValue(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitRename();
              if (e.key === "Escape") cancelRename();
              e.stopPropagation();
            }}
            onClick={(e) => e.stopPropagation()}
          />
        ) : (
          <span className={classes.tabTitle}>{conv.title}</span>
        )}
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
          <button
            ref={projectItemRef}
            type="button"
            className={classes.menuItem}
            data-submenu
            onClick={() => {
              if (projectItemRef.current) {
                const rect = projectItemRef.current.getBoundingClientRect();
                setProjectMenuPos({ top: rect.top - 4, left: rect.right - 1 });
              }
              setProjectMenuOpen(true);
            }}
          >
            <IconFolderPlus size={13} />
            <span style={{ flex: 1 }}>Add to Project</span>
            <IconChevronRight size={11} style={{ opacity: 0.4, marginLeft: 4 }} />
          </button>
          <MenuAction
            icon={<IconPencil size={13} />}
            label="Rename"
            onClick={() => { startRename(); setMenuOpen(false); }}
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

      {projectMenuOpen && (
        <AddToProjectMenu
          conv={conv}
          anchorPos={projectMenuPos}
          onClose={() => {
            setProjectMenuOpen(false);
            setMenuOpen(false);
          }}
        />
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
    renameConversation,
    clearAllConversations,
  } = useConversations();
  const streamingConversations = useUIStore((s) => s.streamingConversations);
  const signalScrollToBottom = useUIStore((s) => s.signalScrollToBottom);
  const activeTabRef = useRef<HTMLButtonElement>(null);
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);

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
      setDeleteTarget(id);
    },
    [],
  );

  const handleConfirmDelete = useCallback(() => {
    if (!deleteTarget) return;
    const remaining = conversations.filter((c) => c.id !== deleteTarget);
    deleteConversation(deleteTarget);
    setDeleteTarget(null);
    // Switch to the left-most (first) remaining tab and scroll to bottom
    if (remaining.length > 0) {
      setActiveConversation(remaining[0].id);
      // Let React render the new messages, then scroll
      requestAnimationFrame(() => signalScrollToBottom());
    }
  }, [deleteTarget, conversations, deleteConversation, setActiveConversation, signalScrollToBottom]);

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
            onDelete={setDeleteTarget}
            onRename={renameConversation}
            onScreenshot={onScreenshot}
            onDump={onDump}
          />
        ))}
      </div>
      <Tooltip label="Delete all chats" position="bottom">
        <ActionIcon
          variant="subtle"
          size="sm"
          color="red"
          aria-label="Delete all chats"
          className={classes.newBtn}
          disabled={conversations.length === 0}
          onClick={() => setClearModalOpen(true)}
        >
          <IconTrashX size={14} stroke={1.5} />
        </ActionIcon>
      </Tooltip>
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

      <ModalPortal open={clearModalOpen} onClose={() => setClearModalOpen(false)}>
          <div className={classes.modal}>
            <div className={classes.modalHeader}>
              <span className={classes.modalTitle}>Delete all chats</span>
              <button
                type="button"
                className={classes.modalClose}
                onClick={() => setClearModalOpen(false)}
              >
                <IconX size={12} />
              </button>
            </div>
            <div className={classes.modalBody}>
              <div className={classes.modalWarning}>
                This will permanently delete all {conversations.length} conversation{conversations.length !== 1 ? "s" : ""}. This action cannot be undone.
              </div>
              <div className={classes.modalList}>
                {conversations.map((conv) => (
                  <div key={conv.id} className={classes.modalListRow}>
                    <span className={classes.modalListTitle}>{conv.title || "Untitled"}</span>
                    <span className={classes.modalListMeta}>
                      {conv.messages.length} msg{conv.messages.length !== 1 ? "s" : ""}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <div className={classes.modalActions}>
              <button
                type="button"
                className={classes.modalBtnCancel}
                onClick={() => setClearModalOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className={classes.modalBtnDanger}
                onClick={() => {
                  clearAllConversations();
                  setClearModalOpen(false);
                }}
              >
                Delete all
              </button>
            </div>
          </div>
      </ModalPortal>

      <ModalPortal open={deleteTarget !== null} onClose={() => setDeleteTarget(null)}>
          <div className={classes.modal}>
            <div className={classes.modalHeader}>
              <span className={classes.modalTitle}>Delete chat</span>
              <button
                type="button"
                className={classes.modalClose}
                onClick={() => setDeleteTarget(null)}
              >
                <IconX size={12} />
              </button>
            </div>
            <div className={classes.modalBody}>
              <div className={classes.modalWarning}>
                Delete "{conversations.find((c) => c.id === deleteTarget)?.title || "Untitled"}"? This action cannot be undone.
              </div>
            </div>
            <div className={classes.modalActions}>
              <button
                type="button"
                className={classes.modalBtnCancel}
                onClick={() => setDeleteTarget(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className={classes.modalBtnDanger}
                onClick={handleConfirmDelete}
              >
                Delete
              </button>
            </div>
          </div>
      </ModalPortal>
    </div>
  );
}
