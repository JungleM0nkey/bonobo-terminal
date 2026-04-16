import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { ModalPortal, Scrollbar } from "@bonobo/ui";
import { exportAsJSON, exportAsMarkdown } from "../../services/exportService";
import { AddToProjectMenu } from "./AddToProjectMenu";
import type { Conversation } from "../../types/chat";
import classes from "./ChatTabBar.module.css";

/** Vertical pixel threshold before a tab drag becomes a tear-off. */
const TEAR_OFF_THRESHOLD_Y = 40;

/** Two-item submenu for Export (Markdown / JSON). */
function ExportMenu({
  conv,
  anchorPos,
  onClose,
}: {
  conv: Conversation;
  anchorPos: { top: number; left: number };
  onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener("mousedown", handler, true);
    return () => document.removeEventListener("mousedown", handler, true);
  }, [onClose]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onClose]);

  return createPortal(
    <div ref={menuRef} className={classes.contextMenu} style={{ top: anchorPos.top, left: anchorPos.left }}>
      <MenuAction icon={<IconFileText size={13} />} label="Markdown" onClick={() => { exportAsMarkdown(conv); onClose(); }} />
      <MenuAction icon={<IconDownload size={13} />} label="JSON" onClick={() => { exportAsJSON(conv); onClose(); }} />
    </div>,
    document.body,
  );
}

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

interface DragState {
  /** ID of the conversation being dragged. */
  draggingId: string;
  /** Pointer position at drag start. */
  startX: number;
  startY: number;
  /** Current pointer position. */
  currentX: number;
  currentY: number;
  /** Whether the drag has crossed the tear-off threshold. */
  isTornOff: boolean;
}

interface ConversationTabProps {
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
  /** Whether this tab is being dragged. */
  isDragging?: boolean;
  /** Drop indicator: "left" or "right" side of this tab. */
  dropSide?: "left" | "right" | null;
  /** Pointer-down handler for drag initiation (attached to the wrapper). */
  onPointerDown?: (e: React.PointerEvent) => void;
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
  isDragging,
  dropSide,
  onPointerDown,
}: ConversationTabProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState("");
  const editInputRef = useRef<HTMLInputElement>(null);
  const tabRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const projectItemRef = useRef<HTMLButtonElement>(null);
  const exportItemRef = useRef<HTMLButtonElement>(null);
  const [menuPos, setMenuPos] = useState({ top: 0, left: 0 });
  const [projectMenuPos, setProjectMenuPos] = useState({ top: 0, left: 0 });
  const [exportMenuPos, setExportMenuPos] = useState({ top: 0, left: 0 });

  // Calculate position when menu opens
  useEffect(() => {
    if (!menuOpen || !tabRef.current) return;
    const rect = tabRef.current.getBoundingClientRect();
    setMenuPos({ top: rect.bottom, left: rect.left });
  }, [menuOpen]);

  // Close on outside click
  useEffect(() => {
    if (!menuOpen || projectMenuOpen || exportMenuOpen) return;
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
  }, [menuOpen, projectMenuOpen, exportMenuOpen]);

  // Close on Escape
  useEffect(() => {
    if (!menuOpen || projectMenuOpen || exportMenuOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [menuOpen, projectMenuOpen, exportMenuOpen]);

  const setTabRef = useCallback((el: HTMLButtonElement | null) => {
    (tabRef as React.MutableRefObject<HTMLButtonElement | null>).current = el;
    if (isActive && activeTabRef) {
      (activeTabRef as React.MutableRefObject<HTMLButtonElement | null>).current = el;
    }
  }, [isActive, activeTabRef]);

  const startRename = useCallback(() => {
    setEditValue(conv.title);
    setEditing(true);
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
    <div
      className={classes.tabWrapper}
      data-conv-id={conv.id}
      data-menu-open={menuOpen || undefined}
      data-drop-left={dropSide === "left" || undefined}
      data-drop-right={dropSide === "right" || undefined}
      onPointerDown={onPointerDown}
    >
      <button
        ref={setTabRef}
        type="button"
        className={classes.tab}
        data-active={isActive || undefined}
        data-dragging={isDragging || undefined}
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
          <button
            ref={exportItemRef}
            type="button"
            className={classes.menuItem}
            data-submenu
            onClick={() => {
              if (exportItemRef.current) {
                const rect = exportItemRef.current.getBoundingClientRect();
                setExportMenuPos({ top: rect.top - 4, left: rect.right - 1 });
              }
              setExportMenuOpen(true);
            }}
          >
            <IconDownload size={13} />
            <span style={{ flex: 1 }}>Export</span>
            <IconChevronRight size={11} style={{ opacity: 0.4, marginLeft: 4 }} />
          </button>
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
      {exportMenuOpen && (
        <ExportMenu
          conv={conv}
          anchorPos={exportMenuPos}
          onClose={() => { setExportMenuOpen(false); setMenuOpen(false); }}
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
    reorderConversations,
  } = useConversations();
  const streamingConversations = useUIStore((s) => s.streamingConversations);
  const signalScrollToBottom = useUIStore((s) => s.signalScrollToBottom);
  const openFloatingChat = useUIStore((s) => s.openFloatingChat);
  const floatingChatWindows = useUIStore((s) => s.floatingChatWindows);
  const dockGhost = useUIStore((s) => s.dockGhost);

  // Hide tabs whose conversation is torn off into a floating window.
  // Closing the floating window drops it from the Map → the tab reappears here.
  const visibleConversations = useMemo(
    () => conversations.filter((c) => !floatingChatWindows.has(c.id)),
    [conversations, floatingChatWindows],
  );

  // Title for the ghost tab shown while a floating window is dragged over the bar.
  const ghostTitle = dockGhost
    ? (conversations.find((c) => c.id === dockGhost.convId)?.title ?? "Untitled")
    : null;
  const activeTabRef = useRef<HTMLButtonElement>(null);
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);

  // ── Drag-to-reorder + tear-off state ──────────────────────────
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [dropSide, setDropSide] = useState<"left" | "right" | null>(null);
  const tabsContainerRef = useRef<HTMLDivElement>(null);
  // Holds the wrapper element + pointer ID for deferred capture.
  // Capture is activated only after movement > 4px so simple clicks fall through to the button.
  const pendingCaptureRef = useRef<{ el: HTMLElement; pointerId: number } | null>(null);

  // Compute drop target from pointer X position against tab rects
  const computeDropTarget = useCallback(
    (pointerX: number): { targetId: string; side: "left" | "right" } | null => {
      const container = tabsContainerRef.current;
      if (!container) return null;
      const tabEls = container.querySelectorAll<HTMLElement>(`[data-conv-id]`);
      for (const tab of tabEls) {
        const rect = tab.getBoundingClientRect();
        const id = tab.dataset.convId!;
        if (id === dragState?.draggingId) continue;
        const midX = rect.left + rect.width / 2;
        if (pointerX >= rect.left && pointerX <= rect.right) {
          return { targetId: id, side: pointerX < midX ? "left" : "right" };
        }
      }
      return null;
    },
    [dragState],
  );

  const handleTabPointerDown = useCallback(
    (e: React.PointerEvent, convId: string) => {
      if (e.button !== 0) return;
      // Don't start drag if clicking the close X or the rename input.
      const target = e.target as HTMLElement;
      if (target.closest(`.${classes.tabClose}`) || target.closest("input")) return;
      // Store for deferred capture — don't capture yet so the button's click can still fire.
      pendingCaptureRef.current = { el: e.currentTarget as HTMLElement, pointerId: e.pointerId };
      setDragState({
        draggingId: convId,
        startX: e.clientX,
        startY: e.clientY,
        currentX: e.clientX,
        currentY: e.clientY,
        isTornOff: false,
      });
      setDropTargetId(null);
      setDropSide(null);
    },
    [],
  );

  // Global pointer move/up handlers for drag (work even if pointer leaves the tab)
  useEffect(() => {
    if (!dragState) return;
    const onMove = (e: PointerEvent) => {
      const dx = e.clientX - dragState.startX;
      const dy = e.clientY - dragState.startY;

      // Activate pointer capture once movement is confirmed, so simple clicks
      // are not swallowed and still reach the button's onClick handler.
      if (pendingCaptureRef.current && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) {
        try {
          pendingCaptureRef.current.el.setPointerCapture(pendingCaptureRef.current.pointerId);
        } catch {
          // Pointer may have already been released before threshold was reached.
        }
        pendingCaptureRef.current = null;
      }

      const isTornOff = dy > TEAR_OFF_THRESHOLD_Y;
      setDragState((prev) =>
        prev ? { ...prev, currentX: e.clientX, currentY: e.clientY, isTornOff } : null,
      );
      if (isTornOff) {
        setDropTargetId(null);
        setDropSide(null);
      } else {
        const drop = computeDropTarget(e.clientX);
        setDropTargetId(drop?.targetId ?? null);
        setDropSide(drop?.side ?? null);
      }
    };
    const onUp = (e: PointerEvent) => {
      pendingCaptureRef.current = null;

      // If the pointer barely moved it was a tap — select the conversation.
      // (setPointerCapture was never activated, so the button's onClick won't fire
      // in cases where capture was set; handle it here as a safety net.)
      const dx = Math.abs(e.clientX - dragState.startX);
      const dy = Math.abs(e.clientY - dragState.startY);
      if (!dragState.isTornOff && dx < 4 && dy < 4) {
        setActiveConversation(dragState.draggingId);
      } else if (dragState.isTornOff) {
        openFloatingChat(dragState.draggingId, {
          left: Math.max(16, dragState.currentX - 120),
          top: Math.max(16, dragState.currentY - 16),
        });
      } else if (dropTargetId && dropSide) {
        const ids = conversations.map((c) => c.id);
        const dragIdx = ids.indexOf(dragState.draggingId);
        const dropIdx = ids.indexOf(dropTargetId);
        if (dragIdx !== -1 && dropIdx !== -1 && dragIdx !== dropIdx) {
          ids.splice(dragIdx, 1);
          const insertIdx = dropSide === "left" ? dropIdx : dropIdx + 1;
          const adjustedIdx = insertIdx > dragIdx ? insertIdx - 1 : insertIdx;
          ids.splice(adjustedIdx, 0, dragState.draggingId);
          reorderConversations(ids);
        }
      }
      setDragState(null);
      setDropTargetId(null);
      setDropSide(null);
    };
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onUp);
    return () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onUp);
    };
  }, [dragState, dropTargetId, dropSide, conversations, reorderConversations, openFloatingChat, computeDropTarget, setActiveConversation]);

  // If the active conversation was torn off, reselect the first visible tab.
  useEffect(() => {
    if (!activeConversationId) return;
    if (!floatingChatWindows.has(activeConversationId)) return;
    const fallback = visibleConversations[0];
    if (fallback) setActiveConversation(fallback.id);
  }, [activeConversationId, floatingChatWindows, visibleConversations, setActiveConversation]);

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
    const remaining = visibleConversations.filter((c) => c.id !== deleteTarget);
    deleteConversation(deleteTarget);
    setDeleteTarget(null);
    if (remaining.length > 0) {
      setActiveConversation(remaining[0].id);
      requestAnimationFrame(() => signalScrollToBottom());
    }
  }, [deleteTarget, visibleConversations, deleteConversation, setActiveConversation, signalScrollToBottom]);

  return (
    <div className={classes.bar}>
      <div
        ref={tabsContainerRef}
        className={`${classes.tabs} bonobo-scrollbar-hidden`}
        data-tab-bar="1"
        data-dock-over={dockGhost !== null || undefined}
      >
        {visibleConversations.map((conv, idx) => (
          <React.Fragment key={conv.id}>
            {dockGhost && dockGhost.insertIndex === idx && (
              <div className={classes.ghostTab} aria-hidden="true">
                {ghostTitle}
              </div>
            )}
            <ConversationTab
              conv={conv}
              isActive={conv.id === activeConversationId}
              isStreaming={streamingConversations.has(conv.id)}
              activeTabRef={activeTabRef}
              onSelect={(id) => {
                // Only select if not actively dragging
                if (!dragState || (Math.abs(dragState.currentX - dragState.startX) < 4 &&
                    Math.abs(dragState.currentY - dragState.startY) < 4)) {
                  setActiveConversation(id);
                }
              }}
              onClose={handleClose}
              onDelete={(id) => setDeleteTarget(id)}
              onRename={renameConversation}
              onScreenshot={onScreenshot}
              onDump={onDump}
              isDragging={dragState?.draggingId === conv.id}
              dropSide={dropTargetId === conv.id ? dropSide : null}
              onPointerDown={(e) => handleTabPointerDown(e, conv.id)}
            />
          </React.Fragment>
        ))}
        {/* Ghost tab at the end if insert index is beyond all visible tabs */}
        {dockGhost && dockGhost.insertIndex >= visibleConversations.length && (
          <div className={classes.ghostTab} aria-hidden="true">
            {ghostTitle}
          </div>
        )}

        {/* Ghost tab following pointer during tear-off */}
        {dragState?.isTornOff && createPortal(
          <div
            className={classes.tabDragGhost}
            style={{ left: dragState.currentX - 60, top: dragState.currentY - 16 }}
          >
            {conversations.find((c) => c.id === dragState.draggingId)?.title ?? ""}
          </div>,
          document.body,
        )}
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
              <Scrollbar className={classes.modalList} style={{ height: "auto" }}>
                {conversations.map((conv) => (
                  <div key={conv.id} className={classes.modalListRow}>
                    <span className={classes.modalListTitle}>{conv.title || "Untitled"}</span>
                    <span className={classes.modalListMeta}>
                      {conv.messages.length} msg{conv.messages.length !== 1 ? "s" : ""}
                    </span>
                  </div>
                ))}
              </Scrollbar>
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
