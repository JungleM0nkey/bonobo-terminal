/**
 * Project detail panel — shows scripts and linked conversations
 * for a selected project. Scripts open in an inline code editor.
 */

import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { ActionIcon, Text, Tooltip, Tabs, notify } from "@bonobo/ui";
import {
  IconCode,
  IconTrash,
  IconMessageCircle,
  IconTerminal2,
  IconFolderOpen,
} from "@tabler/icons-react";
import type { ProjectSummary } from "../../services/projectApi";
import {
  fetchProjectScripts,
  fetchProjectConversations,
  runProjectScript,
  removeProjectScript,
  openFolderInExplorer,
  updateProjectScript,
} from "../../services/projectApi";
import { useUIStore } from "../../stores/uiStore";
import { useConversationStore } from "../../stores/conversationStore";
import type { ProjectScript, ProjectConversation } from "../../services/projectApi";
import { formatDate } from "@bonobo/ui";
import classes from "./ProjectsView.module.css";

const ProjectCodeEditor = lazy(() =>
  import("./ProjectCodeEditor").then((m) => ({ default: m.ProjectCodeEditor })),
);

interface Props {
  project: ProjectSummary;
  onRefresh: () => void;
}

export function ProjectDetail({ project, onRefresh }: Props) {
  const [scripts, setScripts] = useState<ProjectScript[]>([]);
  const [conversations, setConversations] = useState<ProjectConversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<string>("scripts");

  const conversationsById = useConversationStore((s) => s.conversations);
  const setActiveConversation = useConversationStore((s) => s.setActiveConversation);

  // Inline editor state
  const [editorTarget, setEditorTarget] = useState<
    | { scriptId: string; title: string; content: string; language: string | null }
    | null
  >(null);

  // Script run output
  const [runningScript, setRunningScript] = useState<string | null>(null);
  const [scriptOutput, setScriptOutput] = useState<{ output: string; exitCode: number } | null>(null);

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

  const handleOpenScript = useCallback((script: ProjectScript) => {
    setEditorTarget({
      scriptId: script.id,
      title: script.name || `${script.language} script`,
      content: script.content,
      language: script.language,
    });
  }, []);

  const handleEditorSave = useCallback(async (content: string) => {
    if (!editorTarget) return;
    await updateProjectScript(project.id, editorTarget.scriptId, { content });
    loadData();
  }, [editorTarget, project.id, loadData]);

  const handleEditorDelete = useCallback(async () => {
    if (!editorTarget) return;
    await removeProjectScript(project.id, editorTarget.scriptId);
    setScripts((prev) => prev.filter((s) => s.id !== editorTarget.scriptId));
    onRefresh();
  }, [editorTarget, project.id, onRefresh]);

  const handleRunScript = useCallback(async (script: ProjectScript) => {
    setRunningScript(script.id);
    setScriptOutput(null);
    try {
      const result = await runProjectScript(project.id, script.id);
      setScriptOutput(result);
      loadData();
    } catch (err) {
      notify({ title: "Run failed", message: String(err), color: "red" });
    } finally {
      setRunningScript(null);
    }
  }, [project.id, loadData]);

  const handleDeleteScript = useCallback(async (scriptId: string) => {
    try {
      await removeProjectScript(project.id, scriptId);
      setScripts((prev) => prev.filter((s) => s.id !== scriptId));
      if (editorTarget?.scriptId === scriptId) {
        setEditorTarget(null);
      }
      onRefresh();
    } catch {
      notify({ title: "Delete failed", message: "Could not remove script", color: "red" });
    }
  }, [project.id, onRefresh, editorTarget]);

  return (
    <>
      {/* Floating editor — portal-rendered, draggable */}
      {editorTarget && (
        <Suspense fallback={null}>
          <ProjectCodeEditor
            key={editorTarget.scriptId}
            title={editorTarget.title}
            content={editorTarget.content}
            language={editorTarget.language}
            onSave={handleEditorSave}
            onClose={() => setEditorTarget(null)}
            onDelete={handleEditorDelete}
            onRun={async () => {
              const script = scripts.find((s) => s.id === editorTarget.scriptId);
              if (script) await handleRunScript(script);
            }}
            running={runningScript === editorTarget.scriptId}
            output={scriptOutput}
            onClearOutput={() => setScriptOutput(null)}
          />
        </Suspense>
      )}

      {/* Header */}
      <div className={classes.detailHeader}>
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
      <Tabs value={activeTab} onChange={(v) => v && setActiveTab(v)}>
        <Tabs.List px={12}>
          <Tabs.Tab value="scripts" leftSection={<IconCode size={12} />}>
            Scripts ({scripts.length})
          </Tabs.Tab>
          <Tabs.Tab value="conversations" leftSection={<IconMessageCircle size={12} />}>
            Conversations ({conversations.length})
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
                  <Text size="xs" c="dimmed">
                    <span className={classes.langPill}>{script.language}</span>
                    {" "}{formatDate(script.createdAt)}
                    {script.lastRunAt && <> &middot; last run: {formatDate(script.lastRunAt)}</>}
                    {script.lastExitCode !== null && <> &middot; exit: {script.lastExitCode}</>}
                  </Text>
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
