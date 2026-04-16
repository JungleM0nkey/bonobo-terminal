/**
 * Projects panel — two-column layout with project list (left)
 * and project detail (right).
 */

import { type MutableRefObject, useCallback, useEffect, useState } from "react";
import { ActionIcon, Text, TextInput, Tooltip } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import {
  IconFolderCode,
  IconFolder,
  IconTrash,
  IconEdit,
  IconCheck,
  IconX,
  IconSearch,
} from "@tabler/icons-react";
import { ModalPortal } from "@bonobo/ui";
import { useProjects } from "../../hooks/useProjects";
import { ProjectDetail } from "./ProjectDetail";
import { CreateProjectModal } from "./CreateProjectModal";
import type { ProjectSummary } from "../../services/projectApi";
import classes from "./ProjectsView.module.css";

interface Props {
  onCreateRef?: MutableRefObject<(() => void) | null>;
}

export function ProjectsView({ onCreateRef }: Props) {
  const {
    projects,
    loading,
    selectedProject,
    selectedProjectId,
    setSelectedProject,
    refresh,
    create,
    update,
    remove,
  } = useProjects();

  const [createOpen, setCreateOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [deleting, setDeleting] = useState<Set<string>>(new Set());
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);

  // Expose create trigger to parent tab bar
  const handleCreateClick = useCallback(() => setCreateOpen(true), []);
  useEffect(() => {
    if (onCreateRef) onCreateRef.current = handleCreateClick;
    return () => { if (onCreateRef) onCreateRef.current = null; };
  }, [onCreateRef, handleCreateClick]);

  // Auto-select first project when list loads and nothing is selected.
  useEffect(() => {
    if (!loading && !selectedProjectId && projects.length > 0) {
      setSelectedProject(projects[0].id);
    }
  }, [loading, selectedProjectId, projects, setSelectedProject]);

  const handleConfirmDelete = useCallback(async () => {
    if (!deleteTarget) return;
    const id = deleteTarget;
    setDeleteTarget(null);
    setDeleting((prev) => new Set(prev).add(id));
    try {
      await remove(id);
    } catch {
      notifications.show({ title: "Delete failed", message: "Could not delete project", color: "red" });
    }
    setDeleting((prev) => { const next = new Set(prev); next.delete(id); return next; });
  }, [deleteTarget, remove]);

  const handleRenameSubmit = useCallback(async () => {
    if (!renaming || !renaming.name.trim()) return;
    try {
      await update(renaming.id, { name: renaming.name.trim() });
    } catch {
      notifications.show({ title: "Rename failed", message: "Could not rename project", color: "red" });
    }
    setRenaming(null);
  }, [renaming, update]);

  const filtered = filter
    ? projects.filter((p) =>
        p.name.toLowerCase().includes(filter.toLowerCase()) ||
        p.tags.some((t) => t.toLowerCase().includes(filter.toLowerCase())),
      )
    : projects;

  const topLanguages = (p: ProjectSummary) =>
    Object.entries(p.languageCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([lang]) => lang);

  return (
    <div className={classes.container}>
      {/* Filter bar — only shown when there are enough projects to filter */}
      {projects.length > 3 && (
        <div className={classes.controlsBar}>
          <TextInput
            size="xs"
            placeholder="Filter..."
            leftSection={<IconSearch size={12} />}
            value={filter}
            onChange={(e) => setFilter(e.currentTarget.value)}
            styles={{ input: { fontFamily: "var(--font-mono)", fontSize: 10, height: 22, minHeight: 22 } }}
            style={{ flex: 1 }}
          />
        </div>
      )}

      {/* Split layout */}
      <div className={classes.splitLayout}>
        {/* Left: project list */}
        <div className={`${classes.listColumn} bonobo-scrollbar-thin`}>
          {loading ? (
            <div className={classes.empty}>
              <span className={classes.emptySpinner} />
            </div>
          ) : filtered.length === 0 ? (
            <div className={classes.empty}>
              <IconFolderCode size={28} color="var(--mantine-color-dimmed)" />
              <Text size="xs" c="dimmed" ta="center">
                {projects.length === 0 ? "No projects yet" : "No matches"}
              </Text>
              {projects.length === 0 && (
                <Text size="xs" c="dimmed" ta="center">
                  Projects are auto-created when files are written
                </Text>
              )}
            </div>
          ) : (
            filtered.map((project) => (
              <div
                key={project.id}
                className={classes.projectRow}
                data-selected={selectedProjectId === project.id || undefined}
                data-deleting={deleting.has(project.id) || undefined}
                onClick={() => setSelectedProject(project.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === "Enter" && setSelectedProject(project.id)}
              >
                <div className={classes.projectIcon} data-auto={project.autoDetected || undefined}>
                  {project.autoDetected ? <IconFolderCode size={16} /> : <IconFolder size={16} />}
                </div>
                <div className={classes.projectInfo}>
                  {renaming?.id === project.id ? (
                    <div style={{ display: "flex", gap: 4, alignItems: "center" }} onClick={(e) => e.stopPropagation()}>
                      <TextInput
                        size="xs"
                        value={renaming.name}
                        onChange={(e) => setRenaming({ ...renaming, name: e.currentTarget.value })}
                        onKeyDown={(e) => { if (e.key === "Enter") handleRenameSubmit(); if (e.key === "Escape") setRenaming(null); }}
                        styles={{ input: { fontSize: 11, height: 22, minHeight: 22 } }}
                        autoFocus
                        style={{ flex: 1 }}
                      />
                      <ActionIcon variant="subtle" size="xs" color="green" onClick={handleRenameSubmit}>
                        <IconCheck size={10} />
                      </ActionIcon>
                      <ActionIcon variant="subtle" size="xs" onClick={() => setRenaming(null)}>
                        <IconX size={10} />
                      </ActionIcon>
                    </div>
                  ) : (
                    <>
                      <Text size="xs" fw={500} truncate>{project.name}</Text>
                      <div className={classes.projectMeta}>
                        <Text size="xs" c="dimmed">
                          {project.fileCount}f &middot; {project.scriptCount}s
                        </Text>
                        {topLanguages(project).map((lang) => (
                          <span key={lang} className={classes.langPill}>{lang}</span>
                        ))}
                      </div>
                    </>
                  )}
                </div>
                {!renaming && (
                  <div className={classes.projectActions} onClick={(e) => e.stopPropagation()}>
                    <Tooltip label="Rename">
                      <ActionIcon variant="subtle" size="xs" onClick={() => setRenaming({ id: project.id, name: project.name })}>
                        <IconEdit size={10} />
                      </ActionIcon>
                    </Tooltip>
                    <Tooltip label="Delete">
                      <ActionIcon variant="subtle" size="xs" color="red" onClick={() => setDeleteTarget(project.id)}>
                        <IconTrash size={10} />
                      </ActionIcon>
                    </Tooltip>
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        {/* Right: detail */}
        <div className={`${classes.detailColumn} bonobo-scrollbar-thin`}>
          {selectedProject ? (
            <ProjectDetail project={selectedProject} onRefresh={refresh} />
          ) : (
            <div className={classes.empty}>
              <IconFolderCode size={32} color="var(--mantine-color-dimmed)" />
              <Text size="sm" c="dimmed">Select a project</Text>
            </div>
          )}
        </div>
      </div>

      {/* Create modal */}
      <CreateProjectModal
        opened={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreate={create}
      />

      {/* Delete confirmation modal */}
      <ModalPortal open={deleteTarget !== null} onClose={() => setDeleteTarget(null)}>
        <div className={classes.modal}>
          <div className={classes.modalHeader}>
            <span className={classes.modalTitle}>Delete project</span>
            <button type="button" className={classes.modalClose} onClick={() => setDeleteTarget(null)}>
              <IconX size={12} />
            </button>
          </div>
          <div className={classes.modalBody}>
            <div className={classes.modalWarning}>
              Delete "{projects.find((p) => p.id === deleteTarget)?.name || "Untitled"}"? All tracked files and scripts will be unlinked. This cannot be undone.
            </div>
          </div>
          <div className={classes.modalActions}>
            <button type="button" className={classes.modalBtnCancel} onClick={() => setDeleteTarget(null)}>
              Cancel
            </button>
            <button type="button" className={classes.modalBtnDanger} onClick={handleConfirmDelete}>
              Delete
            </button>
          </div>
        </div>
      </ModalPortal>
    </div>
  );
}
