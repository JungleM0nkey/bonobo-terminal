/**
 * Project detail panel — shows files, scripts, and linked conversations
 * for a selected project.
 */

import { useCallback, useEffect, useState } from "react";
import { ActionIcon, Loader, Modal, Tabs, Text, Tooltip } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import {
  IconFile,
  IconCode,
  IconPlayerPlay,
  IconTrash,
  IconEye,
  IconMessageCircle,
  IconAlertTriangle,
  IconFileOff,
} from "@tabler/icons-react";
import type { ProjectSummary } from "../../services/projectApi";
import {
  fetchProjectFiles,
  fetchProjectScripts,
  fetchProjectConversations,
  fetchFileContent,
  runProjectScript,
  removeProjectFile,
  removeProjectScript,
} from "../../services/projectApi";
import type { ProjectFileWithStatus, ProjectScript, ProjectConversation } from "../../services/projectApi";
import { formatBytes, formatDate } from "@bonobo/ui";
import { StreamingMarkdown } from "../chat/StreamingMarkdown";
import classes from "./ProjectsView.module.css";

interface Props {
  project: ProjectSummary;
  onRefresh: () => void;
}

export function ProjectDetail({ project, onRefresh }: Props) {
  const [files, setFiles] = useState<ProjectFileWithStatus[]>([]);
  const [scripts, setScripts] = useState<ProjectScript[]>([]);
  const [conversations, setConversations] = useState<ProjectConversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<string>("files");

  // Viewer modal
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerTitle, setViewerTitle] = useState("");
  const [viewerContent, setViewerContent] = useState<string | null>(null);
  const [viewerLanguage, setViewerLanguage] = useState<string | null>(null);
  const [viewerLoading, setViewerLoading] = useState(false);

  // Script run output
  const [runningScript, setRunningScript] = useState<string | null>(null);
  const [scriptOutput, setScriptOutput] = useState<{ output: string; exitCode: number } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [f, s, c] = await Promise.all([
        fetchProjectFiles(project.id),
        fetchProjectScripts(project.id),
        fetchProjectConversations(project.id),
      ]);
      setFiles(f);
      setScripts(s);
      setConversations(c);
    } catch {
      notifications.show({ title: "Load failed", message: "Could not load project details", color: "red" });
    } finally {
      setLoading(false);
    }
  }, [project.id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleViewFile = useCallback(async (file: ProjectFileWithStatus) => {
    setViewerTitle(file.relativePath);
    setViewerContent(null);
    setViewerLanguage(file.language);
    setViewerLoading(true);
    setViewerOpen(true);
    try {
      const result = await fetchFileContent(project.id, file.id);
      setViewerContent(result?.content ?? "*File not readable.*");
    } catch {
      setViewerContent("*Failed to load file content.*");
    } finally {
      setViewerLoading(false);
    }
  }, [project.id]);

  const handleViewScript = useCallback((script: ProjectScript) => {
    setViewerTitle(script.name || `${script.language} script`);
    setViewerLanguage(script.language);
    setViewerContent("```" + script.language + "\n" + script.content + "\n```");
    setViewerLoading(false);
    setViewerOpen(true);
  }, []);

  const handleRunScript = useCallback(async (script: ProjectScript) => {
    setRunningScript(script.id);
    setScriptOutput(null);
    try {
      const result = await runProjectScript(project.id, script.id);
      setScriptOutput(result);
      loadData(); // refresh to update lastRunAt
    } catch (err) {
      notifications.show({ title: "Run failed", message: String(err), color: "red" });
    } finally {
      setRunningScript(null);
    }
  }, [project.id, loadData]);

  const handleDeleteFile = useCallback(async (fileId: string) => {
    try {
      await removeProjectFile(project.id, fileId);
      setFiles((prev) => prev.filter((f) => f.id !== fileId));
      onRefresh();
    } catch {
      notifications.show({ title: "Delete failed", message: "Could not remove file from project", color: "red" });
    }
  }, [project.id, onRefresh]);

  const handleDeleteScript = useCallback(async (scriptId: string) => {
    try {
      await removeProjectScript(project.id, scriptId);
      setScripts((prev) => prev.filter((s) => s.id !== scriptId));
      onRefresh();
    } catch {
      notifications.show({ title: "Delete failed", message: "Could not remove script", color: "red" });
    }
  }, [project.id, onRefresh]);

  const viewerMarkdown = viewerContent
    ? (viewerLanguage && !viewerContent.startsWith("```"))
      ? "```" + viewerLanguage + "\n" + viewerContent + "\n```"
      : viewerContent
    : null;

  return (
    <>
      {/* Header */}
      <div className={classes.detailHeader}>
        <div className={classes.detailName}>
          <Text size="sm" fw={600}>{project.name}</Text>
          {project.autoDetected && (
            <Text size="xs" c="dimmed" fs="italic">auto-detected</Text>
          )}
        </div>
        <div className={classes.detailCwd}>{project.cwd}</div>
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
          <Tabs.Tab value="files" leftSection={<IconFile size={12} />}>
            Files ({files.length})
          </Tabs.Tab>
          <Tabs.Tab value="scripts" leftSection={<IconCode size={12} />}>
            Scripts ({scripts.length})
          </Tabs.Tab>
          <Tabs.Tab value="conversations" leftSection={<IconMessageCircle size={12} />}>
            Conversations ({conversations.length})
          </Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="files">
          {loading ? (
            <div className={classes.empty}><span className={classes.emptySpinner} /></div>
          ) : files.length === 0 ? (
            <div className={classes.empty}>
              <IconFile size={28} color="var(--mantine-color-dimmed)" />
              <Text size="xs" c="dimmed">No files tracked</Text>
            </div>
          ) : (
            files.map((file) => (
              <div
                key={file.id}
                className={classes.fileRow}
                data-missing={!file.exists || undefined}
                onClick={() => file.exists && handleViewFile(file)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === "Enter" && file.exists && handleViewFile(file)}
              >
                <div className={classes.fileIcon}>
                  {file.exists ? <IconFile size={16} /> : <IconFileOff size={16} />}
                </div>
                <div className={classes.fileInfo}>
                  <Text size="xs" fw={500} truncate style={{ fontFamily: "var(--font-mono)" }}>
                    {file.relativePath}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {file.language && <span className={classes.langPill}>{file.language}</span>}
                    {" "}
                    {file.exists && file.sizeBytes !== null ? formatBytes(file.sizeBytes) : ""}
                    {!file.exists && <><IconAlertTriangle size={10} style={{ verticalAlign: "middle" }} /> missing</>}
                    {" "}&middot; {file.sourceTool}
                  </Text>
                </div>
                <div className={classes.fileActions} onClick={(e) => e.stopPropagation()}>
                  {file.exists && (
                    <Tooltip label="View">
                      <ActionIcon variant="subtle" size="xs" onClick={() => handleViewFile(file)}>
                        <IconEye size={12} />
                      </ActionIcon>
                    </Tooltip>
                  )}
                  <Tooltip label="Remove from project">
                    <ActionIcon variant="subtle" size="xs" color="red" onClick={() => handleDeleteFile(file.id)}>
                      <IconTrash size={12} />
                    </ActionIcon>
                  </Tooltip>
                </div>
              </div>
            ))
          )}
        </Tabs.Panel>

        <Tabs.Panel value="scripts">
          {loading ? (
            <div className={classes.empty}><span className={classes.emptySpinner} /></div>
          ) : scripts.length === 0 ? (
            <div className={classes.empty}>
              <IconCode size={28} color="var(--mantine-color-dimmed)" />
              <Text size="xs" c="dimmed">No scripts recorded</Text>
            </div>
          ) : (
            <>
              {scripts.map((script) => (
                <div key={script.id} className={classes.scriptRow}>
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
                  <div className={classes.scriptActions}>
                    <Tooltip label="View script">
                      <ActionIcon variant="subtle" size="xs" onClick={() => handleViewScript(script)}>
                        <IconEye size={12} />
                      </ActionIcon>
                    </Tooltip>
                    <Tooltip label="Re-run script">
                      <ActionIcon
                        variant="subtle"
                        size="xs"
                        color="green"
                        loading={runningScript === script.id}
                        onClick={() => handleRunScript(script)}
                      >
                        <IconPlayerPlay size={12} />
                      </ActionIcon>
                    </Tooltip>
                    <Tooltip label="Delete script">
                      <ActionIcon variant="subtle" size="xs" color="red" onClick={() => handleDeleteScript(script.id)}>
                        <IconTrash size={12} />
                      </ActionIcon>
                    </Tooltip>
                  </div>
                </div>
              ))}
              {scriptOutput && (
                <div style={{ padding: "0 12px 12px" }}>
                  <Text size="xs" fw={500} mb={4}>Output (exit: {scriptOutput.exitCode})</Text>
                  <div className={classes.scriptOutput}>{scriptOutput.output}</div>
                </div>
              )}
            </>
          )}
        </Tabs.Panel>

        <Tabs.Panel value="conversations">
          {loading ? (
            <div className={classes.empty}><span className={classes.emptySpinner} /></div>
          ) : conversations.length === 0 ? (
            <div className={classes.empty}>
              <IconMessageCircle size={28} color="var(--mantine-color-dimmed)" />
              <Text size="xs" c="dimmed">No linked conversations</Text>
            </div>
          ) : (
            conversations.map((conv) => (
              <div key={conv.conversationId} className={classes.convRow}>
                <div className={classes.convIcon}>
                  <IconMessageCircle size={16} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <Text size="xs" fw={500} truncate style={{ fontFamily: "var(--font-mono)" }}>
                    {conv.conversationId}
                  </Text>
                  <Text size="xs" c="dimmed">{formatDate(conv.linkedAt)}</Text>
                </div>
              </div>
            ))
          )}
        </Tabs.Panel>
      </Tabs>

      {/* File / Script viewer modal */}
      <Modal
        opened={viewerOpen}
        onClose={() => setViewerOpen(false)}
        title={<Text size="sm" fw={500} truncate style={{ flex: 1, minWidth: 0 }}>{viewerTitle}</Text>}
        size="xl"
        centered
        padding="md"
        classNames={{ body: classes.viewerBody }}
      >
        <div className={classes.viewerContainer}>
          {viewerLoading ? (
            <div className={classes.viewerLoading}><Loader size="sm" /></div>
          ) : viewerMarkdown ? (
            <StreamingMarkdown content={viewerMarkdown} isStreaming={false} />
          ) : null}
        </div>
      </Modal>
    </>
  );
}
