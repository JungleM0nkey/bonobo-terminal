/**
 * Files tab — lists every file under the project cwd merged with tracking
 * status, rendered as a collapsible tree using the app's shared tree-branch
 * pattern (├── trunk + branch stub via `--tree-*` vars). Folders
 * collapse/expand; file rows surface four actions (open in editor, copy
 * path, untrack/add, reveal in file manager).
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActionIcon,
  Text,
  Tooltip,
  notify,
  formatDate,
  getFileIcon,
  getFileExtension,
  getFileTypeColor,
} from "@bonobo/ui";
import {
  IconFolder,
  IconFolderOpen,
  IconFile,
  IconChevronRight,
  IconCopy,
  IconStar,
  IconStarOff,
  IconEdit,
  IconExternalLink,
} from "@tabler/icons-react";
import { PanelLoading } from "../shared/PanelLoading";
import {
  fetchProjectAllFiles,
  openProjectFile,
  addFileToProject,
  removeProjectFile,
  openFolderInExplorer,
} from "../../services/projectApi";
import type { ProjectFileEntry, ProjectSummary } from "../../services/projectApi";
import { useUIStore } from "../../stores/uiStore";
import { useProjectFilesWatcher } from "../../hooks/projects/useProjectFilesWatcher";
import classes from "./ProjectDetail.module.css";

interface Props {
  project: ProjectSummary;
  /** Bump to force a refetch (Sync button, live-write signals, etc.). */
  refreshKey: number;
}

/** Tree node — either a folder (children only) or a leaf file (entry only). */
type TreeNode = FolderNode | FileNode;
interface FolderNode {
  kind: "folder";
  name: string;
  path: string;
  children: TreeNode[];
}
interface FileNode {
  kind: "file";
  name: string;
  path: string;
  entry: ProjectFileEntry;
}

/** Build a folder tree from a flat list of project file entries. */
function buildFileTree(entries: ProjectFileEntry[]): TreeNode[] {
  const root: FolderNode = { kind: "folder", name: "", path: "", children: [] };

  for (const entry of entries) {
    const parts = entry.relativePath.split("/");
    let cursor: FolderNode = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const segment = parts[i];
      const segmentPath = parts.slice(0, i + 1).join("/");
      let next = cursor.children.find(
        (c): c is FolderNode => c.kind === "folder" && c.name === segment,
      );
      if (!next) {
        next = { kind: "folder", name: segment, path: segmentPath, children: [] };
        cursor.children.push(next);
      }
      cursor = next;
    }
    cursor.children.push({
      kind: "file",
      name: parts[parts.length - 1],
      path: entry.relativePath,
      entry,
    });
  }

  // Folders first, then files, each alphabetized.
  const sort = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });
    for (const n of nodes) if (n.kind === "folder") sort(n.children);
  };
  sort(root.children);
  return root.children;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ProjectFilesTab({ project, refreshKey }: Props) {
  const [entries, setEntries] = useState<ProjectFileEntry[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set([""])); // root open
  const [pulseCount, setPulseCount] = useState(0);
  const openProjectEditor = useUIStore((s) => s.openProjectEditor);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchProjectAllFiles(project.id);
      setEntries(result.entries);
      setTruncated(result.truncated);
    } catch {
      notify({ title: "Load failed", message: "Could not list project files", color: "red" });
    } finally {
      setLoading(false);
    }
  }, [project.id]);

  // Live filesystem watcher — server pushes a `pulse` on debounced changes,
  // we bump a counter to re-fire the load effect.
  useProjectFilesWatcher(project.id, useCallback(() => {
    setPulseCount((n) => n + 1);
  }, []));

  useEffect(() => {
    void load();
  }, [load, refreshKey, pulseCount]);

  const tree = useMemo(() => buildFileTree(entries), [entries]);

  const toggleFolder = useCallback((path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const handleOpen = useCallback(async (entry: ProjectFileEntry) => {
    try {
      const { scriptId } = await openProjectFile(project.id, entry.relativePath);
      openProjectEditor(project.id, scriptId);
      // Refresh so the row now shows as tracked.
      if (!entry.tracked) void load();
    } catch (err) {
      notify({ title: "Open failed", message: String(err), color: "red" });
    }
  }, [project.id, openProjectEditor, load]);

  const handleCopyPath = useCallback(async (entry: ProjectFileEntry) => {
    const abs = `${project.cwd.replace(/\/$/, "")}/${entry.relativePath}`;
    try {
      await navigator.clipboard.writeText(abs);
      notify({ title: "Copied", message: abs, color: "teal", autoClose: 2000 });
    } catch {
      notify({ title: "Copy failed", message: "Clipboard unavailable", color: "red" });
    }
  }, [project.cwd]);

  const handleToggleTrack = useCallback(async (entry: ProjectFileEntry) => {
    try {
      if (entry.tracked && entry.fileId) {
        await removeProjectFile(project.id, entry.fileId);
      } else {
        await addFileToProject(project.id, entry.relativePath);
      }
      void load();
    } catch (err) {
      notify({ title: "Track failed", message: String(err), color: "red" });
    }
  }, [project.id, load]);

  const handleReveal = useCallback(async (entry: ProjectFileEntry) => {
    const abs = `${project.cwd.replace(/\/$/, "")}/${entry.relativePath}`;
    // Open the containing directory — file managers don't generally accept
    // file targets and we don't want to launch the file in its associated app.
    const dir = abs.includes("/") ? abs.slice(0, abs.lastIndexOf("/")) : abs;
    try {
      await openFolderInExplorer(dir);
    } catch {
      notify({ title: "Open failed", message: "Could not open folder", color: "red" });
    }
  }, [project.cwd]);

  if (loading) {
    return <PanelLoading variant="list" rows={6} rowHeight={28} />;
  }

  if (entries.length === 0) {
    return (
      <div className={classes.empty}>
        <IconFile size={28} color="var(--bonobo-color-dimmed)" />
        <Text size="xs" c="dimmed">No files found in this folder</Text>
      </div>
    );
  }

  return (
    <div className={classes.fileTree}>
      {truncated && (
        <div className={classes.fileTruncatedBanner}>
          <Text size="xs" c="dimmed">
            Listing truncated at 1000 files. Refine the project cwd if needed.
          </Text>
        </div>
      )}
      <ul className={classes.treeList}>
        {tree.map((node) => (
          <TreeNodeView
            key={node.path}
            node={node}
            expanded={expanded}
            onToggleFolder={toggleFolder}
            onOpen={handleOpen}
            onCopyPath={handleCopyPath}
            onToggleTrack={handleToggleTrack}
            onReveal={handleReveal}
          />
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Recursive node renderer
// ---------------------------------------------------------------------------

interface NodeProps {
  node: TreeNode;
  expanded: Set<string>;
  onToggleFolder: (path: string) => void;
  onOpen: (entry: ProjectFileEntry) => void;
  onCopyPath: (entry: ProjectFileEntry) => void;
  onToggleTrack: (entry: ProjectFileEntry) => void;
  onReveal: (entry: ProjectFileEntry) => void;
}

function TreeNodeView(props: NodeProps) {
  const { node, expanded } = props;

  if (node.kind === "folder") {
    const isOpen = expanded.has(node.path);
    const childCount = node.children.length;
    return (
      <li className={classes.treeRow}>
        <button
          type="button"
          className={classes.folderNode}
          onClick={() => props.onToggleFolder(node.path)}
          aria-expanded={isOpen}
          aria-label={`${isOpen ? "Collapse" : "Expand"} ${node.name}`}
        >
          <span className={classes.folderChevron} data-open={isOpen || undefined} aria-hidden="true">
            <IconChevronRight size={11} />
          </span>
          {isOpen
            ? <IconFolderOpen size={13} color="var(--bonobo-color-blue-4)" />
            : <IconFolder size={13} color="var(--bonobo-color-blue-4)" />}
          <Text size="xs" fw={500} className={classes.fileName}>{node.name}</Text>
          <span className={classes.folderCount}>{childCount}</span>
        </button>
        {isOpen && (
          <ul className={classes.treeList}>
            {node.children.map((c) => (
              <TreeNodeView key={c.path} {...props} node={c} />
            ))}
          </ul>
        )}
      </li>
    );
  }

  return <FileRow {...props} node={node} />;
}

function FileRow({
  node,
  onOpen,
  onCopyPath,
  onToggleTrack,
  onReveal,
}: NodeProps & { node: FileNode }) {
  const { entry } = node;
  const FileTypeIcon = getFileIcon(node.name, false);
  const typeColor = getFileTypeColor(getFileExtension(node.name));
  // Tracked files keep their natural file-type color; untracked files dim to
  // surface tracked ones visually.
  const iconColor = entry.tracked
    ? `var(--bonobo-color-${typeColor}-5)`
    : "var(--bonobo-color-dimmed)";
  return (
    <li className={classes.treeRow}>
      <div
        className={classes.fileNode}
        onClick={() => onOpen(entry)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter") onOpen(entry);
        }}
        data-tracked={entry.tracked ? "true" : undefined}
      >
        <FileTypeIcon size={14} stroke={1.5} color={iconColor} />
        <div className={classes.fileInfo}>
          <Text size="xs" className={classes.fileName} truncate>{node.name}</Text>
          <div className={classes.fileMeta}>
            {entry.language && <span className={classes.langPill}>{entry.language}</span>}
            <Text size="xs" c="dimmed" component="span">{formatSize(entry.sizeBytes)}</Text>
            {entry.mtimeMs > 0 && (
              <Text size="xs" c="dimmed" component="span">
                &middot; modified {formatDate(entry.mtimeMs)}
              </Text>
            )}
            {entry.birthtimeMs > 0 && (
              <Text size="xs" c="dimmed" component="span">
                &middot; created {formatDate(entry.birthtimeMs)}
              </Text>
            )}
          </div>
        </div>
        <div className={classes.fileActions} onClick={(e) => e.stopPropagation()}>
          <Tooltip label="Open in editor">
            <ActionIcon variant="subtle" size="xs" onClick={() => onOpen(entry)}>
              <IconEdit size={12} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label="Copy path">
            <ActionIcon variant="subtle" size="xs" onClick={() => onCopyPath(entry)}>
              <IconCopy size={12} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label={entry.tracked ? "Untrack file" : "Track file"}>
            <ActionIcon variant="subtle" size="xs" onClick={() => onToggleTrack(entry)}>
              {entry.tracked ? <IconStarOff size={12} /> : <IconStar size={12} />}
            </ActionIcon>
          </Tooltip>
          <Tooltip label="Reveal in file manager">
            <ActionIcon variant="subtle" size="xs" onClick={() => onReveal(entry)}>
              <IconExternalLink size={12} />
            </ActionIcon>
          </Tooltip>
        </div>
      </div>
    </li>
  );
}
