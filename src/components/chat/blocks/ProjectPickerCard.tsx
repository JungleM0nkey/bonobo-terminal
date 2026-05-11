/**
 * Inline project-picker widget rendered as a system message.
 *
 * Appears before the first LLM call when the user's message looks like it
 * will create files/scripts. The user can link the conversation to an
 * existing project, create a new one, or skip.
 *
 * On confirmation the widget message is removed and the original user message
 * is forwarded to the LLM.
 */

import { useCallback, useEffect, useState } from "react";
import { IconFolder, IconFolderPlus, IconArrowRight, IconX } from "@tabler/icons-react";
import { useConversationStore } from "../../../stores/conversationStore.js";
import { storageService } from "../../../services/storageService.js";
import { useChat, consumePendingFile } from "../../../hooks/chat/useChat.js";
import {
  fetchProjects,
  linkConversation,
  createProject,
  type ProjectSummary,
} from "../../../services/projectApi/index.js";
import { CreateProjectModal } from "../../projects/CreateProjectModal.js";
import classes from "./ProjectPickerCard.module.css";

interface Props {
  pendingMessage: string;
  conversationId: string;
}

export function ProjectPickerCard({ pendingMessage, conversationId }: Props) {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const { sendMessage } = useChat();

  useEffect(() => {
    fetchProjects()
      .then((p) => setProjects(p))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  /** Complete the project selection: link, persist, remove widget, send. */
  const confirm = useCallback(
    async (projectId: string | null) => {
      if (busy) return;
      setBusy(true);

      // Link conversation to project if one was selected
      if (projectId) {
        linkConversation(projectId, conversationId).catch(() => {});
      }

      const projectIdToSave = projectId ?? "none";
      const convStore = useConversationStore.getState();

      // Update in-memory store
      convStore.setConversationProject(conversationId, projectIdToSave);

      // Persist projectId to IndexedDB (non-blocking)
      const updatedConv = convStore.conversations.get(conversationId);
      if (updatedConv) {
        storageService
          .saveConversation({
            id: updatedConv.id,
            title: updatedConv.title,
            model: updatedConv.model,
            cwd: updatedConv.cwd,
            createdAt: updatedConv.createdAt,
            updatedAt: updatedConv.updatedAt,
            sortOrder: updatedConv.sortOrder ?? 0,
            projectId: projectIdToSave,
          })
          .catch(() => {});
      }

      // Remove widget message (it's the last message, no LLM message added yet)
      convStore.removeLastMessage(conversationId);

      // Retrieve any pending file attachment
      const pendingFile = consumePendingFile(conversationId);

      // Forward the original message to the LLM
      await sendMessage(conversationId, pendingMessage, pendingFile);
    },
    [busy, conversationId, pendingMessage, sendMessage],
  );

  const handleSkip = useCallback(() => confirm(null), [confirm]);

  const handleProjectClick = useCallback(
    (projectId: string) => confirm(projectId),
    [confirm],
  );

  const handleCreateDone = useCallback(
    async (data: { name: string; cwd: string; description?: string; tags?: string[] }) => {
      setCreateOpen(false);
      try {
        const proj = await createProject(data);
        await confirm(proj.id);
      } catch {
        // If project creation fails, skip silently
        await confirm(null);
      }
    },
    [confirm],
  );

  return (
    <>
      <div className={classes.card}>
        <div className={classes.header}>
          <IconFolder size={13} className={classes.headerIcon} />
          <span className={classes.headerText}>
            Organize this in a project?
          </span>
          <button
            type="button"
            className={classes.dismissBtn}
            onClick={handleSkip}
            disabled={busy}
            aria-label="Skip"
          >
            <IconX size={11} />
          </button>
        </div>

        <div className={classes.body}>
          {loading && <div className={classes.hint}>Loading projects…</div>}

          {!loading && projects.length === 0 && (
            <div className={classes.hint}>No projects yet — create one below.</div>
          )}

          {!loading && projects.length > 0 && (
            <div className={classes.projectList}>
              {projects.slice(0, 6).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={classes.projectRow}
                  onClick={() => handleProjectClick(p.id)}
                  disabled={busy}
                >
                  <IconFolder size={12} className={classes.rowIcon} />
                  <span className={classes.rowName}>{p.name}</span>
                  <span className={classes.rowCwd}>{p.cwd.replace(/^\/home\/[^/]+/, "~")}</span>
                  <IconArrowRight size={11} className={classes.rowArrow} />
                </button>
              ))}
            </div>
          )}
        </div>

        <div className={classes.footer}>
          <button
            type="button"
            className={classes.newBtn}
            onClick={() => setCreateOpen(true)}
            disabled={busy}
          >
            <IconFolderPlus size={12} />
            New Project…
          </button>
          <button
            type="button"
            className={classes.skipBtn}
            onClick={handleSkip}
            disabled={busy}
          >
            Skip
          </button>
        </div>
      </div>

      <CreateProjectModal
        opened={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreate={handleCreateDone}
        linkedChatTitle={pendingMessage.slice(0, 50)}
      />
    </>
  );
}
