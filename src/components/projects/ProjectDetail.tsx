/**
 * Project detail panel — shows scripts and linked conversations
 * for a selected project. Scripts open in an inline code editor.
 */

import { useCallback, useEffect, useState } from "react";
import { ActionIcon, Text, Tooltip, Tabs, notify } from "@bonobo/ui";
import {
  IconCode,
  IconTrash,
  IconMessageCircle,
  IconTerminal2,
  IconFolderOpen,
  IconEdit,
  IconCheck,
  IconX,
  IconFolder,
  IconFolderCode,
} from "@tabler/icons-react";
import type { ProjectSummary } from "../../services/projectApi";
import {
  fetchProjectScripts,
  fetchProjectConversations,
  removeProjectScript,
  unlinkConversation,
  openFolderInExplorer,
} from "../../services/projectApi";
import { useUIStore } from "../../stores/uiStore";
import { useConversationStore } from "../../stores/conversationStore";
import type { ProjectScript, ProjectConversation } from "../../services/projectApi";
import { formatDate } from "@bonobo/ui";
import classes from "./ProjectsView.module.css";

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
  const [scripts, setScripts] = useState<ProjectScript[]>([]);
  const [conversations, setConversations] = useState<ProjectConversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<string>("scripts");

  const conversationsById = useConversationStore((s) => s.conversations);
  const conversationsLoaded = useConversationStore((s) => s.conversationsLoaded);
  const setActiveConversation = useConversationStore((s) => s.setActiveConversation);
  const openProjectEditor = useUIStore((s) => s.openProjectEditor);
  const projectsUpdatedSeq = useUIStore((s) => s.projectsUpdatedSeq);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [s, c] = await Promise.all([
        fetchProjectScripts(project.id),
        fetchProjectConversations(project.id),
      ]);
      setScripts(s);
      setConversations(c);
    } catch {
      notify({ title: "Load failed", message: "Could not load project details", color: "red" });
    } finally {
      setLoading(false);
    }
  }, [project.id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Re-fetch when the global editor signals a save/run/delete.
  useEffect(() => {
    if (projectsUpdatedSeq > 0) loadData();
  }, [projectsUpdatedSeq, loadData]);

  const handleOpenScript = useCallback((script: ProjectScript) => {
    openProjectEditor(project.id, script.id);
  }, [project.id, openProjectEditor]);

  const handleDeleteScript = useCallback(async (scriptId: string) => {
    try {
      await removeProjectScript(project.id, scriptId);
      setScripts((prev) => prev.filter((s) => s.id !== scriptId));
      onRefresh();
    } catch {
      notify({ title: "Delete failed", message: "Could not remove script", color: "red" });
    }
  }, [project.id, onRefresh]);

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
            </>
          )}
        </div>
        <div className={classes.detailCwdRow}>
          <div className={classes.detailCwd}>{project.cwd}</div>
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
          <Tabs.Tab value="scripts" leftSection={<IconCode size={12} />}>
            Scripts{scripts.length > 0 ? ` (${scripts.length})` : ""}
          </Tabs.Tab>
          <Tabs.Tab value="conversations" leftSection={<IconMessageCircle size={12} />}>
            Conversations{conversations.length > 0 ? ` (${conversationsTabLabel})` : ""}
          </Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="scripts">
          {loading ? (
            <div className={classes.empty}><span className={classes.emptySpinner} /></div>
          ) : scripts.length === 0 ? (
            <div className={classes.empty}>
              <IconCode size={28} color="var(--bonobo-color-dimmed)" />
              <Text size="xs" c="dimmed">No scripts recorded</Text>
            </div>
          ) : (
            <>
            {scripts.map((script) => (
              <div
                key={script.id}
                className={classes.scriptRow}
                onClick={() => handleOpenScript(script)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === "Enter" && handleOpenScript(script)}
                style={{ cursor: "pointer" }}
              >
                <div className={classes.scriptIcon}>
                  <IconCode size={16} />
                </div>
                <div className={classes.scriptInfo}>
                  <Text size="xs" fw={500} truncate>
                    {script.name || `${script.language} script`}
                  </Text>
                  <div className={classes.scriptMeta}>
                    <span className={classes.langPill}>{script.language}</span>
                    <Text size="xs" c="dimmed" component="span">
                      {formatDate(script.createdAt)}
                      {script.lastRunAt && <> &middot; last run: {formatDate(script.lastRunAt)}</>}
                      {script.lastExitCode !== null && <> &middot; exit: {script.lastExitCode}</>}
                    </Text>
                  </div>
                </div>
                <div className={classes.scriptActions} onClick={(e) => e.stopPropagation()}>
                  <Tooltip label="Delete script">
                    <ActionIcon variant="subtle" size="xs" color="red" onClick={() => handleDeleteScript(script.id)}>
                      <IconTrash size={12} />
                    </ActionIcon>
                  </Tooltip>
                </div>
              </div>
            ))}
            </>
          )}
        </Tabs.Panel>

        <Tabs.Panel value="conversations">
          {loading ? (
            <div className={classes.empty}><span className={classes.emptySpinner} /></div>
          ) : conversations.length === 0 ? (
            <div className={classes.empty}>
              <IconMessageCircle size={28} color="var(--bonobo-color-dimmed)" />
              <Text size="xs" c="dimmed">No linked conversations</Text>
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
      </Tabs>
    </>
  );
}
