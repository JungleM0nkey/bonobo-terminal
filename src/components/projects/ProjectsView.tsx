/**
 * Projects panel — two-column layout with project list (left)
 * and project detail (right).
 */

import { type MutableRefObject, useCallback, useEffect, useState } from "react";
import { Text, notify } from "@bonobo/ui";
import {
  IconFolderCode,
  IconFolder,
  IconX,
  IconSearch,
  IconGripVertical,
} from "@tabler/icons-react";
import { ModalPortal } from "@bonobo/ui";
import { useProjects } from "../../hooks/projects/useProjects";
import { useProjectListDnd } from "../../hooks/projects/useProjectListDnd";
import { ProjectDetail } from "./ProjectDetail";
import { CreateProjectModal } from "./CreateProjectModal";
import { PanelLoading } from "../shared/PanelLoading";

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
    reorder,
  } = useProjects();

  const [createOpen, setCreateOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [deleting, setDeleting] = useState<Set<string>>(new Set());
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);

  const handleReorderError = useCallback(() => {
    notify({ title: "Reorder failed", message: "Could not save project order", color: "red" });
  }, []);

  const { containerRef, dragState, dropTargetId, getGripProps, getItemProps } =
    useProjectListDnd({
      items: projects,
      onReorder: reorder,
      onError: handleReorderError,
    });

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
      notify({ title: "Delete failed", message: "Could not delete project", color: "red" });
    }
    setDeleting((prev) => { const next = new Set(prev); next.delete(id); return next; });
  }, [deleteTarget, remove]);

  const handleRenameSubmit = useCallback(async () => {
    if (!renaming || !renaming.name.trim()) return;
    try {
      await update(renaming.id, { name: renaming.name.trim() });
    } catch {
      notify({ title: "Rename failed", message: "Could not rename project", color: "red" });
    }
    setRenaming(null);
  }, [renaming, update]);

  const filtered = filter
    ? projects.filter((p) =>
        p.name.toLowerCase().includes(filter.toLowerCase()) ||
        p.tags.some((t) => t.toLowerCase().includes(filter.toLowerCase())),
      )
    : projects;

  return (
    <div className={classes.container}>
      {/* Split layout */}
      <div className={classes.splitLayout}>
        {/* Left: project list */}
        <div className={`${classes.listColumn} bonobo-scrollbar-thin`}>
          {loading ? (
            <PanelLoading variant="list" rows={6} rowHeight={48} />
          ) : filtered.length === 0 ? (
            <div className={classes.empty}>
              <IconFolderCode size={28} color="var(--bonobo-color-dimmed)" />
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
            <div ref={containerRef} className={classes.listContent}>
              {projects.length > 3 && (
                <div className={classes.filterWrapper}>
                  <IconSearch size={12} className={classes.filterIcon} />
                  <input
                    type="text"
                    className={classes.filterInput}
                    placeholder="Filter..."
                    value={filter}
                    onChange={(e) => setFilter(e.currentTarget.value)}
                  />
                </div>
              )}
              {filtered.map((project) => (
                <div
                  key={project.id}
                  className={classes.projectRowWrapper}
                  data-dragging={dragState?.draggingId === project.id || undefined}
                >
                  {dropTargetId === project.id && dragState?.draggingId !== project.id && (
                    <div className={classes.dropIndicator} />
                  )}
                  <div
                    {...getItemProps(project.id)}
                    className={classes.projectRow}
                    data-selected={selectedProjectId === project.id || undefined}
                    data-deleting={deleting.has(project.id) || undefined}
                    onClick={() => setSelectedProject(project.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => e.key === "Enter" && setSelectedProject(project.id)}
                  >
                    <div className={classes.gripHandle} {...getGripProps(project.id)}>
                      <IconGripVertical size={12} />
                    </div>
                    <div className={classes.projectIcon} data-auto={project.autoDetected || undefined}>
                      {project.autoDetected ? <IconFolderCode size={16} /> : <IconFolder size={16} />}
                    </div>
                    <div className={classes.projectInfo}>
                      <Text size="xs" fw={500} truncate>{project.name}</Text>
                      <div className={classes.projectMeta}>
                        <Text size="xs" c="dimmed" truncate title={project.cwd}>
                          {project.cwd}
                        </Text>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right: detail */}
        <div className={`${classes.detailColumn} bonobo-scrollbar-thin`}>
          {selectedProject ? (
            <ProjectDetail
              project={selectedProject}
              onRefresh={refresh}
              renaming={renaming}
              onStartRename={(id, name) => setRenaming({ id, name })}
              onChangeRename={(name) =>
                setRenaming((prev) => (prev ? { ...prev, name } : prev))
              }
              onSubmitRename={handleRenameSubmit}
              onCancelRename={() => setRenaming(null)}
              onRequestDelete={(id) => setDeleteTarget(id)}
            />
          ) : (
            <div className={classes.empty}>
              <IconFolderCode size={32} color="var(--bonobo-color-dimmed)" />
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
