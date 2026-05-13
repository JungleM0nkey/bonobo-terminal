/**
 * "Link or start chat" modal — shown when the user clicks the empty-state CTA
 * in the Projects panel's Conversations tab. Two affordances:
 *   - **Start new chat**: creates a fresh conversation, pre-links it to the
 *     project, switches the active conversation, and closes the modal.
 *   - **Link existing**: searchable list of conversations not yet linked to
 *     this project. Click a row to link.
 */

import { useCallback, useMemo, useState } from "react";
import { Modal, Button, Text, notify } from "@bonobo/ui";
import { IconSearch, IconMessageCircle, IconPlus } from "@tabler/icons-react";
import { formatDate } from "@bonobo/ui";
import { linkConversation } from "../../services/projectApi";
import { useConversationStore } from "../../stores/conversationStore";
import { useConversations } from "../../hooks/chat/useConversations";
import { storageService } from "../../services/storageService";
import classes from "./LinkOrStartChatModal.module.css";

interface Props {
  projectId: string;
  /** IDs of conversations already linked — excluded from the picker list. */
  alreadyLinkedIds: ReadonlySet<string>;
  opened: boolean;
  onClose: () => void;
  /** Called after a successful link or start-chat so the caller can refresh
   *  its conversation list. */
  onLinked: () => void;
}

export function LinkOrStartChatModal({
  projectId,
  alreadyLinkedIds,
  opened,
  onClose,
  onLinked,
}: Props) {
  const conversationsById = useConversationStore((s) => s.conversations);
  const setActiveConversation = useConversationStore((s) => s.setActiveConversation);
  const setConversationProject = useConversationStore((s) => s.setConversationProject);
  const { createConversation } = useConversations();

  const [filter, setFilter] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  // Build the candidate list once per render.
  const candidates = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const all = Array.from(conversationsById.values())
      .filter((c) => !alreadyLinkedIds.has(c.id))
      .filter((c) => c.projectId !== projectId)
      .sort((a, b) => (b.sortOrder ?? b.updatedAt) - (a.sortOrder ?? a.updatedAt));
    if (!q) return all;
    return all.filter((c) => (c.title || "Untitled").toLowerCase().includes(q));
  }, [conversationsById, alreadyLinkedIds, projectId, filter]);

  const handleClose = useCallback(() => {
    if (busyId || starting) return;
    setFilter("");
    onClose();
  }, [busyId, starting, onClose]);

  const handleLink = useCallback(
    async (conversationId: string) => {
      setBusyId(conversationId);
      try {
        await linkConversation(projectId, conversationId);
        // Reflect the link locally so the active conversation knows its project.
        setConversationProject(conversationId, projectId);
        // Persist the projectId on the conversation row (Dexie).
        const conv = useConversationStore.getState().conversations.get(conversationId);
        if (conv) {
          await storageService.saveConversation({
            id: conv.id,
            title: conv.title,
            model: conv.model,
            cwd: conv.cwd,
            createdAt: conv.createdAt,
            updatedAt: conv.updatedAt,
            sortOrder: conv.sortOrder,
            planMode: conv.planMode,
            projectId,
          });
        }
        notify({ title: "Linked", message: conv?.title || "Conversation", color: "teal", autoClose: 2000 });
        onLinked();
        handleClose();
      } catch {
        notify({ title: "Link failed", message: "Could not link conversation", color: "red" });
      } finally {
        setBusyId(null);
      }
    },
    [projectId, setConversationProject, onLinked, handleClose],
  );

  const handleStartChat = useCallback(async () => {
    setStarting(true);
    try {
      const id = await createConversation("New Chat");
      setConversationProject(id, projectId);
      // Best-effort backend link.
      linkConversation(projectId, id).catch(() => {});
      const conv = useConversationStore.getState().conversations.get(id);
      if (conv) {
        // Persist the projectId on the conversation row.
        await storageService.saveConversation({
          id: conv.id,
          title: conv.title,
          model: conv.model,
          cwd: conv.cwd,
          createdAt: conv.createdAt,
          updatedAt: conv.updatedAt,
          sortOrder: conv.sortOrder,
          planMode: conv.planMode,
          projectId,
        });
      }
      setActiveConversation(id);
      onLinked();
      handleClose();
    } catch {
      notify({ title: "Could not start chat", message: "Try again", color: "red" });
    } finally {
      setStarting(false);
    }
  }, [createConversation, projectId, setConversationProject, setActiveConversation, onLinked, handleClose]);

  if (!opened) return null;

  return (
    <Modal opened onClose={handleClose} title="Link or start chat" size="md">
      <div className={classes.body}>
        <div className={classes.section}>
          <span className={classes.sectionLabel}>Start fresh</span>
          <div className={classes.startChatRow}>
            <Button
              leftSection={<IconPlus size={12} />}
              size="xs"
              onClick={handleStartChat}
              loading={starting}
            >
              Start new chat
            </Button>
            <Text size="xs" c="dimmed">
              A new conversation linked to this project.
            </Text>
          </div>
        </div>

        <div className={classes.divider} aria-hidden="true" />

        <div className={classes.section}>
          <span className={classes.sectionLabel}>Link existing</span>
          <div className={classes.filterWrapper}>
            <IconSearch size={12} className={classes.filterIcon} />
            <input
              type="text"
              className={classes.filterInput}
              placeholder="Filter conversations…"
              value={filter}
              onChange={(e) => setFilter(e.currentTarget.value)}
              autoFocus
            />
          </div>
          {candidates.length === 0 ? (
            <div className={classes.emptyList}>
              {conversationsById.size === 0
                ? "No conversations yet."
                : filter
                  ? "No matches."
                  : "All conversations are already linked."}
            </div>
          ) : (
            <div className={`${classes.list} bonobo-scrollbar-thin`}>
              {candidates.map((conv) => (
                <div
                  key={conv.id}
                  className={classes.row}
                  role="button"
                  tabIndex={0}
                  aria-disabled={busyId === conv.id || undefined}
                  onClick={() => !busyId && handleLink(conv.id)}
                  onKeyDown={(e) => {
                    if ((e.key === "Enter" || e.key === " ") && !busyId) {
                      e.preventDefault();
                      handleLink(conv.id);
                    }
                  }}
                >
                  <div className={classes.rowIcon}>
                    <IconMessageCircle size={14} />
                  </div>
                  <div className={classes.rowInfo}>
                    <Text size="xs" fw={500} truncate>
                      {conv.title || "Untitled"}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {formatDate(conv.updatedAt)}
                    </Text>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
