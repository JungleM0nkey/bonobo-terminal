import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ActionIcon, Button, FloatingWindow, Modal, Tooltip } from "@bonobo/ui";
import {
  IconBug,
  IconCamera,
  IconDownload,
  IconFileText,
  IconFolderPlus,
  IconMessage,
  IconPencil,
  IconTrash,
  IconX,
} from "@tabler/icons-react";
import { useConversationStore } from "../../../stores/conversationStore.js";
import { useUIStore } from "../../../stores/uiStore.js";
import { useDownloadStore } from "../../../stores/downloadStore.js";
import { useSettingsStore } from "../../../stores/settingsStore.js";
import { useConversations } from "../../../hooks/chat/useConversations.js";
import { useConversationBody } from "../../../hooks/chat/useConversationBody.js";
import { captureScreenshot } from "../../../services/screenshotService.js";
import { exportAsJSON, exportAsMarkdown } from "../../../services/exportService.js";
import { apiFetch } from "../../../services/api.js";
import { AddToProjectMenu } from "../sidebar/AddToProjectMenu.js";
import { ChatMessages } from "../messages/ChatMessages.js";
import { bottomLeftMinimizedAnchor } from "../../../utils/floatingWindow.js";
import classes from "./FloatingChatWindow.module.css";
import utilClasses from "../../../styles/utilities.module.css";

/** Vertical tolerance around the tab bar rect for the dock drop zone. */
const DOCK_PAD_TOP = 10;
const DOCK_PAD_BOTTOM = 24;

export function FloatingChatWindow({
  convId,
  initialPos,
}: {
  convId: string;
  initialPos: { left: number; top: number };
}) {
  const conv = useConversationStore((s) => s.conversations.get(convId));
  // Phase D2: load the body for this convId. The floating window pins the
  // conv (via uiStore.floatingChatWindows) so the body cache never evicts it.
  const { messages: bodyMessages } = useConversationBody(convId);
  const isStreaming = useUIStore((s) => s.streamingConversations.has(convId));
  const closeFloatingChat = useUIStore((s) => s.closeFloatingChat);
  const setDockGhost = useUIStore((s) => s.setDockGhost);
  const showToast = useUIStore((s) => s.showToast);
  const floatingChatWindows = useUIStore((s) => s.floatingChatWindows);
  const presetLabel = useSettingsStore((s) => s.presetLabel);
  const presetIsRemote = useUIStore((s) => s.presetIsRemote);
  const conversationMap = useConversationStore((s) => s.conversations);
  const conversations = useMemo(
    () => Array.from(conversationMap.values()).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)),
    [conversationMap],
  );
  const reorderConversations = useConversationStore((s) => s.reorderConversations);
  const { renameConversation, deleteConversation } = useConversations();

  const [docking, setDocking] = useState(false);
  // Tracks the last computed insert index so onDragEnd can use it without stale closure.
  const pendingInsertRef = useRef<number | null>(null);
  // Ref on the chat messages area for screenshot capture.
  const chatRef = useRef<HTMLDivElement>(null);

  // Rename state
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const renameInputRef = useRef<HTMLInputElement>(null);

  // Delete confirmation
  const [deleteOpen, setDeleteOpen] = useState(false);

  // Add to Project submenu anchor position (null = closed)
  const [projectMenuPos, setProjectMenuPos] = useState<{ top: number; left: number } | null>(null);

  // Export submenu anchor position (null = closed)
  const [exportMenuPos, setExportMenuPos] = useState<{ top: number; left: number } | null>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  // Auto-close if the conversation was deleted while floating.
  useEffect(() => {
    if (!conv) closeFloatingChat(convId);
  }, [conv, convId, closeFloatingChat]);

  // Safety: clear ghost if this window unmounts for any reason.
  useEffect(() => {
    return () => setDockGhost(null);
  }, [setDockGhost]);

  // Close export menu on outside click.
  useEffect(() => {
    if (!exportMenuPos) return;
    const handler = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuPos(null);
      }
    };
    document.addEventListener("mousedown", handler, true);
    return () => document.removeEventListener("mousedown", handler, true);
  }, [exportMenuPos]);

  const getTabBarRect = useCallback((): DOMRect | null => {
    const el = document.querySelector<HTMLElement>("[data-tab-bar]");
    return el ? el.getBoundingClientRect() : null;
  }, []);

  const isOverTabBar = useCallback(
    (x: number, y: number): boolean => {
      const rect = getTabBarRect();
      if (!rect) return false;
      return (
        x >= rect.left &&
        x <= rect.right &&
        y >= rect.top - DOCK_PAD_TOP &&
        y <= rect.bottom + DOCK_PAD_BOTTOM
      );
    },
    [getTabBarRect],
  );

  const computeInsertIndex = useCallback((x: number): number => {
    const tabBarEl = document.querySelector<HTMLElement>("[data-tab-bar]");
    if (!tabBarEl) return 0;
    const tabEls = tabBarEl.querySelectorAll<HTMLElement>("[data-conv-id]");
    let insertIndex = 0;
    for (let i = 0; i < tabEls.length; i++) {
      const mid = tabEls[i].getBoundingClientRect().left + tabEls[i].getBoundingClientRect().width / 2;
      if (x > mid) insertIndex = i + 1;
      else break;
    }
    return insertIndex;
  }, []);

  const handleDragMove = useCallback(
    ({ x, y }: { x: number; y: number }) => {
      if (!isOverTabBar(x, y)) {
        if (pendingInsertRef.current !== null) {
          pendingInsertRef.current = null;
          setDockGhost(null);
        }
        return;
      }
      const insertIndex = computeInsertIndex(x);
      pendingInsertRef.current = insertIndex;
      setDockGhost({ convId, insertIndex });
    },
    [convId, isOverTabBar, computeInsertIndex, setDockGhost],
  );

  const handleDragEnd = useCallback(
    ({ x, y }: { x: number; y: number }) => {
      const over = isOverTabBar(x, y);
      const insertIndex = pendingInsertRef.current;
      pendingInsertRef.current = null;

      if (!over || insertIndex === null) {
        setDockGhost(null);
        return;
      }

      setDocking(true);

      setTimeout(() => {
        // Compute the new sort order: insert convId at insertIndex among
        // currently visible conversations (all except other floating ones).
        const visibleIds = conversations
          .filter((c) => !floatingChatWindows.has(c.id))
          .map((c) => c.id);
        const allIds = conversations.map((c) => c.id);
        const withoutDocked = allIds.filter((id) => id !== convId);

        // Map insertIndex (relative to visible) to position in the full ordered list.
        const insertBeforeId = visibleIds[insertIndex] ?? null;
        const insertPos =
          insertBeforeId !== null ? withoutDocked.indexOf(insertBeforeId) : withoutDocked.length;

        reorderConversations([
          ...withoutDocked.slice(0, insertPos),
          convId,
          ...withoutDocked.slice(insertPos),
        ]);

        setDockGhost(null);
        closeFloatingChat(convId);
      }, 180);
    },
    [convId, isOverTabBar, conversations, floatingChatWindows, reorderConversations, closeFloatingChat, setDockGhost],
  );

  // ── Header action handlers ──────────────────────────────────

  const handleScreenshot = useCallback(async () => {
    if (!chatRef.current || !conv || conv.messageCount === 0) {
      showToast("No messages to capture");
      return;
    }
    try {
      const settings = useSettingsStore.getState();
      const result = await captureScreenshot(chatRef.current, {
        quality: settings.captureQuality,
        format: settings.captureFormat,
        saveServer: settings.captureSaveServer,
        copyClipboard: settings.captureCopyClipboard,
      });
      const toastByStatus: Record<typeof result.clipboard, string> = {
        copied: "Screenshot saved and copied to clipboard",
        skipped: "Screenshot saved",
        failed: "Screenshot saved (clipboard copy failed)",
      };
      showToast(toastByStatus[result.clipboard]);
      const ui = useUIStore.getState();
      if (result.savedServer && result.entry) {
        if (settings.isTabVisible("screenshots")) {
          ui.setActiveRightTab("screenshots");
        }
        ui.signalScreenshotsRefresh();
        ui.highlightScreenshot(result.entry.id);
      }
    } catch {
      showToast("Failed to capture screenshot");
    }
  }, [conv, showToast]);

  const handleDump = useCallback(async () => {
    try {
      // Phase D2: read messages from the body cache. The floating window
      // pins the conv, so the body is always loaded.
      const dumpBody = bodyMessages;
      const res = await apiFetch(`/api/chat/${convId}/debug-dump`, {
        method: "POST",
        body: JSON.stringify({ messages: dumpBody }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const result = await res.json();

      useDownloadStore.getState().addDownload({
        id: result.downloadId,
        url: `debug-dump://${convId}`,
        filename: result.filename,
        status: "complete",
        downloaded: result.totalBytes,
        total: result.totalBytes,
        speed: 0,
        percent: 100,
        path: result.path,
      });

      showToast(`Debug dump saved: ${result.filename}`);
      useUIStore.getState().setActiveRightTab("downloads");
      useUIStore.getState().highlightDownload(result.downloadId);
    } catch {
      showToast("Failed to export debug dump");
    }
  }, [convId, conv, showToast]);

  const handleStartRename = useCallback(() => {
    setRenameValue(conv?.title ?? "");
    setIsRenaming(true);
    requestAnimationFrame(() => renameInputRef.current?.select());
  }, [conv]);

  const handleCommitRename = useCallback(() => {
    const trimmed = renameValue.trim();
    if (trimmed && trimmed !== conv?.title) {
      renameConversation(convId, trimmed);
    }
    setIsRenaming(false);
  }, [renameValue, conv, convId, renameConversation]);

  const handleCancelRename = useCallback(() => {
    setIsRenaming(false);
  }, []);

  const handleDeleteConfirm = useCallback(() => {
    setDeleteOpen(false);
    deleteConversation(convId);
    closeFloatingChat(convId);
  }, [convId, deleteConversation, closeFloatingChat]);

  const handleAddToProjectClick = useCallback((e: React.MouseEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setProjectMenuPos({ top: rect.bottom + 4, left: rect.left });
  }, []);

  if (!conv) return null;

  const messages = bodyMessages;
  const streamingMessageId =
    isStreaming && messages.length > 0 ? messages[messages.length - 1].id : null;

  const headerExtras = isRenaming ? (
    <div className={classes.renameRow}>
      <input
        ref={renameInputRef}
        className={classes.renameInput}
        value={renameValue}
        onChange={(e) => setRenameValue(e.target.value)}
        onBlur={handleCommitRename}
        onKeyDown={(e) => {
          if (e.key === "Enter") handleCommitRename();
          if (e.key === "Escape") { e.preventDefault(); handleCancelRename(); }
          e.stopPropagation();
        }}
        onClick={(e) => e.stopPropagation()}
      />
      <button type="button" className={classes.renameCancel} onMouseDown={handleCancelRename}>
        <IconX size={11} />
      </button>
    </div>
  ) : (
    <>
      <Tooltip label="Screenshot" position="bottom" openDelay={600}>
        <ActionIcon variant="subtle" size="xs" color="gray" onClick={handleScreenshot} className={utilClasses.fwBtn}>
          <IconCamera size={12} stroke={1.5} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label="Dump" position="bottom" openDelay={600}>
        <ActionIcon variant="subtle" size="xs" color="gray" onClick={handleDump} className={utilClasses.fwBtn}>
          <IconBug size={12} stroke={1.5} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label="Export" position="bottom" openDelay={600} disabled={!!exportMenuPos}>
        <ActionIcon
          variant="subtle"
          size="xs"
          color="gray"
          onClick={(e) => {
            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
            setExportMenuPos((p) => (p ? null : { top: rect.bottom + 4, left: rect.left }));
          }}
          className={utilClasses.fwBtn}
        >
          <IconDownload size={12} stroke={1.5} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label="Add to Project" position="bottom" openDelay={600}>
        <ActionIcon variant="subtle" size="xs" color="gray" onClick={handleAddToProjectClick} className={utilClasses.fwBtn}>
          <IconFolderPlus size={12} stroke={1.5} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label="Rename" position="bottom" openDelay={600}>
        <ActionIcon variant="subtle" size="xs" color="gray" onClick={handleStartRename} className={utilClasses.fwBtn}>
          <IconPencil size={12} stroke={1.5} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label="Delete" position="bottom" openDelay={600}>
        <ActionIcon variant="subtle" size="xs" color="red" onClick={() => setDeleteOpen(true)} className={utilClasses.fwBtn}>
          <IconTrash size={12} stroke={1.5} />
        </ActionIcon>
      </Tooltip>
    </>
  );

  return (
    <>
      <FloatingWindow
        className="bonoboFloating"
        title={conv.title || "Untitled"}
        titleIcon={
          <IconMessage
            size={13}
            stroke={1.5}
            color={isStreaming ? "var(--bonobo-color-green-5)" : "var(--bonobo-color-blue-5)"}
          />
        }
        headerExtras={headerExtras}
        initialPos={initialPos}
        onClose={() => closeFloatingChat(convId)}
        onDragMove={handleDragMove}
        onDragEnd={handleDragEnd}
        docking={docking}
        minimizedAnchor={bottomLeftMinimizedAnchor}
      >
        <div
          ref={chatRef}
          style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}
        >
          <ChatMessages
            messages={messages}
            streamingMessageId={streamingMessageId}
            model={presetLabel}
            modelIsRemote={presetIsRemote}
            conversationId={convId}
          />
        </div>
      </FloatingWindow>

      {projectMenuPos && (
        <AddToProjectMenu
          conv={conv}
          anchorPos={projectMenuPos}
          onClose={() => setProjectMenuPos(null)}
        />
      )}

      {exportMenuPos && createPortal(
        <div
          ref={exportMenuRef}
          className={classes.exportMenu}
          style={{ top: exportMenuPos.top, left: exportMenuPos.left }}
        >
          <button type="button" className={classes.exportMenuItem} onClick={() => { exportAsMarkdown(conv, bodyMessages); setExportMenuPos(null); }}>
            <IconFileText size={12} />
            <span>Markdown</span>
          </button>
          <button type="button" className={classes.exportMenuItem} onClick={() => { exportAsJSON(conv, bodyMessages); setExportMenuPos(null); }}>
            <IconDownload size={12} />
            <span>JSON</span>
          </button>
        </div>,
        document.body,
      )}

      <Modal
        opened={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title={
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <IconTrash size={14} />
            Delete chat
          </span>
        }
        size="md"
      >
        <div className={classes.modalBody}>
          <div className={classes.modalWarning}>
            Delete "{conv.title || "Untitled"}"? This action cannot be undone.
          </div>
        </div>
        <Modal.Footer>
          <Button variant="subtle" onClick={() => setDeleteOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="filled"
            color="danger"
            onClick={handleDeleteConfirm}
          >
            Delete
          </Button>
        </Modal.Footer>
      </Modal>
    </>
  );
}
