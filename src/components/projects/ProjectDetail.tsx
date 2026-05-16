/**
 * Project detail panel — shows files and linked conversations for the
 * selected project. Files open in an inline code editor.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { ActionIcon, Button, Text, Tooltip, Tabs, notify } from "@bonobo/ui";
import {
  IconTrash,
  IconMessageCircle,
  IconMessagePlus,
  IconTerminal2,
  IconFolderOpen,
  IconEdit,
  IconCheck,
  IconX,
  IconFolder,
  IconFolderCode,
  IconRefresh,
  IconArrowsMove,
  IconFiles,
  IconPlayerPlay,
} from "@tabler/icons-react";
import { LinkOrStartChatModal } from "./LinkOrStartChatModal";
import { MoveProjectModal } from "./MoveProjectModal";
import { ProjectFilesTab } from "./ProjectFilesTab";
import { RunConfigsPanel } from "./RunConfigsPanel";
import { RunnerLogView } from "./RunnerLogView";
import { RunnerPreview } from "./RunnerPreview";
import type { ProjectSummary } from "../../services/projectApi";
import {
  fetchProjectConversations,
  unlinkConversation,
  openFolderInExplorer,
  syncProjectFiles,
} from "../../services/projectApi";
import { useUIStore } from "../../stores/uiStore";
import { useConversationStore } from "../../stores/conversationStore";
import { useProjectScriptsStore } from "../../stores/projectScriptsStore";
import { useRunnersStore } from "../../stores/runnersStore";
import type { ProjectConversation } from "../../services/projectApi";
import { formatDate } from "@bonobo/ui";
import { PanelLoading } from "../shared/PanelLoading";
import classes from "./ProjectDetail.module.css";

interface Props {
  project: ProjectSummary;
  onRefresh: () => void;
  renaming: { id: string; name: string } | null;
  onStartRename: (id: string, currentName: string) => void;
  onChangeRename: (name: string) => void;
  onSubmitRename: () => void;
  onCancelRename: () => void;
  onRequestDelete: (id: string) => void;
}

export function ProjectDetail({
  project,
  onRefresh,
  renaming,
  onStartRename,
  onChangeRename,
  onSubmitRename,
  onCancelRename,
  onRequestDelete,
}: Props) {
  const isRenaming = renaming?.id === project.id;
  const [conversations, setConversations] = useState<ProjectConversation[]>([]);
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [activeTab, setActiveTab] = useState<string>("files");
  const [linkChatOpen, setLinkChatOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [selectedRid, setSelectedRid] = useState<string | null>(null);

  const conversationsById = useConversationStore((s) => s.conversations);
  const conversationsLoaded = useConversationStore((s) => s.conversationsLoaded);
  const setActiveConversation = useConversationStore((s) => s.setActiveConversation);
  const projectsUpdatedSeq = useUIStore((s) => s.projectsUpdatedSeq);

  // Drop the local selection if the runner disappears from the store (stopped,
  // crashed-then-removed, or wiped by setAllForProject on reload).
  const runnerExists = useRunnersStore(
    (s) => (selectedRid ? Boolean(s.byProject[project.id]?.[selectedRid]) : false),
  );
  useEffect(() => {
    if (selectedRid && !runnerExists) setSelectedRid(null);
  }, [selectedRid, runnerExists]);

  const loadConversations = useCallback(async () => {
    setLoadingConversations(true);
    try {
      const c = await fetchProjectConversations(project.id);
      setConversations(c);
    } catch {
      notify({ title: "Load failed", message: "Could not load project details", color: "red" });
    } finally {
      setLoadingConversations(false);
    }
  }, [project.id]);

  // Conversations: local fetch.
  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  // Re-fetch conversations when the global editor signals a save/run/delete.
  // The project_scripts cache invalidation is handled in BootstrapEffects.
  useEffect(() => {
    if (projectsUpdatedSeq === 0) return;
    loadConversations();
  }, [projectsUpdatedSeq, loadConversations]);

  const loading = loadingConversations;

  const alreadyLinkedIds = useMemo(
    () => new Set(conversations.map((c) => c.conversationId)),
    [conversations],
  );

  // Walk the project cwd, register untracked files, and upsert scripts (so the
  // editor can open them). Same operation the LLM's `sync_project_files` tool
  // performs.
  const handleSync = useCallback(async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const result = await syncProjectFiles(project.id, true);
      useProjectScriptsStore.getState().invalidate(project.id);
      void useProjectScriptsStore.getState().loadForProject(project.id);
      onRefresh();
      const noop = result.filesAdded === 0 && result.scriptsAdded === 0;
      notify({
        title: noop ? "Already in sync" : "Synced",
        message: noop
          ? `No new files (${result.alreadyTracked} already tracked).`
          : `+${result.filesAdded} files${result.truncated ? " (truncated)" : ""}.`,
        color: noop ? "gray" : "teal",
        autoClose: 3000,
      });
    } catch {
      notify({ title: "Sync failed", message: "Could not scan project directory", color: "red" });
    } finally {
      setSyncing(false);
    }
  }, [project.id, syncing, onRefresh]);

  const handleUnlinkConversation = useCallback(async (conversationId: string) => {
    try {
      await unlinkConversation(project.id, conversationId);
      setConversations((prev) => prev.filter((c) => c.conversationId !== conversationId));
      onRefresh();
    } catch {
      notify({ title: "Unlink failed", message: "Could not remove deleted conversation", color: "red" });
    }
  }, [project.id, onRefresh]);

  // Tab-count label split: "live + deleted" when there are tombstones,
  // bare live count otherwise. Falls back to total length while the Dexie
  // hydration is still in flight to avoid a flash of "0 + N".
  let conversationsTabLabel: string | number = conversations.length;
  if (conversationsLoaded) {
    const live = conversations.filter((c) => conversationsById.has(c.conversationId)).length;
    const deleted = conversations.length - live;
    conversationsTabLabel = deleted > 0 ? `${live} + ${deleted}` : live;
  }

  return (
    <>
      {/* Header */}
      <div className={classes.detailHeader}>
        <div className={classes.detailName}>
          {isRenaming ? (
            <div className={classes.detailNameEdit}>
              <input
                type="text"
                className={classes.renameInput}
                value={renaming.name}
                onChange={(e) => onChangeRename(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") onSubmitRename();
                  if (e.key === "Escape") onCancelRename();
                }}
                autoFocus
              />
              <ActionIcon variant="subtle" size="xs" color="green" onClick={onSubmitRename}>
                <IconCheck size={10} />
              </ActionIcon>
              <ActionIcon variant="subtle" size="xs" onClick={onCancelRename}>
                <IconX size={10} />
              </ActionIcon>
            </div>
          ) : (
            <>
              {project.autoDetected ? (
                <IconFolderCode size={14} color="var(--bonobo-color-teal-4)" />
              ) : (
                <IconFolder size={14} color="var(--bonobo-color-blue-4)" />
              )}
              <Text size="sm" fw={600} truncate>{project.name}</Text>
              <div className={classes.nameActions}>
                <Tooltip label="Rename">
                  <ActionIcon
                    variant="subtle"
                    size="xs"
                    onClick={() => onStartRename(project.id, project.name)}
                  >
                    <IconEdit size={12} />
                  </ActionIcon>
                </Tooltip>
                <Tooltip label="Delete">
                  <ActionIcon
                    variant="subtle"
                    size="xs"
                    color="red"
                    onClick={() => onRequestDelete(project.id)}
                  >
                    <IconTrash size={12} />
                  </ActionIcon>
                </Tooltip>
              </div>
            </>
          )}
        </div>
        <div className={classes.detailCwdRow}>
          <button
            type="button"
            className={classes.detailCwd}
            onClick={() => setMoveOpen(true)}
            aria-label={`Move project from ${project.cwd}`}
            title="Click to move or re-anchor this project"
          >
            {project.cwd}
          </button>
          <div className={classes.cwdActions}>
            <Tooltip label="Open in terminal">
              <ActionIcon
                variant="subtle"
                size="xs"
                onClick={() => {
                  const send = useUIStore.getState().sendToTerminal;
                  if (send) {
                    const safeCwd = project.cwd.replace(/'/g, `'\\''`);
                    send(`cd '${safeCwd}'\n`);
                    useUIStore.getState().setActiveRightTab("terminal");
                  }
                }}
              >
                <IconTerminal2 size={12} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label="Open in file explorer">
              <ActionIcon
                variant="subtle"
                size="xs"
                onClick={() => {
                  openFolderInExplorer(project.cwd).catch(() => {
                    notify({ title: "Open failed", message: "Could not open folder in file manager", color: "red" });
                  });
                }}
              >
                <IconFolderOpen size={12} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label={syncing ? "Syncing…" : "Sync files from disk"}>
              <ActionIcon
                variant="subtle"
                size="xs"
                onClick={handleSync}
                disabled={syncing}
                aria-busy={syncing}
                className={syncing ? classes.syncSpinning : undefined}
              >
                <IconRefresh size={12} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label="Move or re-anchor project">
              <ActionIcon
                variant="subtle"
                size="xs"
                onClick={() => setMoveOpen(true)}
              >
                <IconArrowsMove size={12} />
              </ActionIcon>
            </Tooltip>
          </div>
        </div>
        {project.tags.length > 0 && (
          <div className={classes.detailTags}>
            {project.tags.map((tag) => (
              <span key={tag} className={classes.tagPill}>{tag}</span>
            ))}
          </div>
        )}
        {project.description && (
          <Text size="xs" c="dimmed" mt={4}>{project.description}</Text>
        )}
      </div>

      {/* Tabs */}
      <Tabs
        value={activeTab}
        onChange={(v) => v && setActiveTab(v)}
        variant="subtle"
      >
        <Tabs.List>
          <Tabs.Tab value="files" leftSection={<IconFiles size={12} />}>
            Files
          </Tabs.Tab>
          <Tabs.Tab value="conversations" leftSection={<IconMessageCircle size={12} />}>
            Conversations{conversations.length > 0 ? ` (${conversationsTabLabel})` : ""}
          </Tabs.Tab>
          <Tabs.Tab value="runners" leftSection={<IconPlayerPlay size={12} />}>
            Runners
          </Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="files">
          <ProjectFilesTab project={project} refreshKey={projectsUpdatedSeq} />
        </Tabs.Panel>

        <Tabs.Panel value="conversations">
          {loading ? (
            <PanelLoading variant="list" rows={4} rowHeight={48} />
          ) : conversations.length === 0 ? (
            <div className={classes.empty}>
              <IconMessageCircle size={28} color="var(--bonobo-color-dimmed)" />
              <Text size="xs" c="dimmed">No linked conversations</Text>
              <Button
                size="xs"
                variant="default"
                leftSection={<IconMessagePlus size={12} />}
                onClick={() => setLinkChatOpen(true)}
              >
                Link or start chat
              </Button>
            </div>
          ) : (
            conversations.map((conv) => {
              const full = conversationsById.get(conv.conversationId);
              // Only treat a missing-from-Dexie row as tombstoned AFTER the
              // hydration has actually completed — otherwise every linked
              // conversation flashes "deleted" during boot while Dexie loads.
              const isDeleted = conversationsLoaded && !full;
              if (isDeleted) {
                const idShort = conv.conversationId.slice(0, 8);
                return (
                  <div
                    key={conv.conversationId}
                    className={classes.convRow}
                    data-deleted
                    aria-label={`Deleted conversation ${idShort}`}
                  >
                    <div className={classes.convIcon}>
                      <IconMessageCircle size={16} />
                    </div>
                    <div className={classes.convInfo}>
                      <div className={classes.convDeletedHeader}>
                        <Text size="xs" fw={500} truncate>Deleted conversation</Text>
                        <span className={classes.deletedPill}>DELETED</span>
                      </div>
                      <Text size="xs" c="dimmed">
                        <code>{idShort}</code> &middot; linked {formatDate(conv.linkedAt)}
                      </Text>
                    </div>
                    <div className={classes.convActions}>
                      <Tooltip label="Remove from project">
                        <ActionIcon
                          variant="subtle"
                          size="xs"
                          color="red"
                          onClick={() => handleUnlinkConversation(conv.conversationId)}
                          aria-label={`Unlink deleted conversation ${idShort}`}
                        >
                          <IconX size={12} />
                        </ActionIcon>
                      </Tooltip>
                    </div>
                  </div>
                );
              }
              const title = full?.title || "Untitled";
              const dateTs = full?.createdAt ?? conv.linkedAt;
              const openConv = () => setActiveConversation(conv.conversationId);
              return (
                <div
                  key={conv.conversationId}
                  className={classes.convRow}
                  role="button"
                  tabIndex={0}
                  onClick={openConv}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openConv();
                    }
                  }}
                >
                  <div className={classes.convIcon}>
                    <IconMessageCircle size={16} />
                  </div>
                  <div className={classes.convInfo}>
                    <Text size="xs" fw={500} truncate>{title}</Text>
                    <Text size="xs" c="dimmed">{formatDate(dateTs)}</Text>
                  </div>
                </div>
              );
            })
          )}
        </Tabs.Panel>

        <Tabs.Panel value="runners">
          <div className={classes.runnersTab}>
            <RunConfigsPanel projectId={project.id} onSelectRunner={setSelectedRid} />
            {selectedRid && (
              <div className={classes.runnerDetail}>
                <RunnerPreview projectId={project.id} rid={selectedRid} />
                <RunnerLogView projectId={project.id} rid={selectedRid} />
              </div>
            )}
          </div>
        </Tabs.Panel>
      </Tabs>

      <LinkOrStartChatModal
        projectId={project.id}
        alreadyLinkedIds={alreadyLinkedIds}
        opened={linkChatOpen}
        onClose={() => setLinkChatOpen(false)}
        onLinked={loadConversations}
      />

      <MoveProjectModal
        project={project}
        opened={moveOpen}
        onClose={() => setMoveOpen(false)}
        onMoved={onRefresh}
      />
    </>
  );
}
