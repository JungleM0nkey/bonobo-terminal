/**
 * Projects panel — two-column layout with project list (left)
 * and project detail (right).
 */

import { type MutableRefObject, useCallback, useEffect, useRef, useState } from "react";
import { ActionIcon, Text, Tooltip, notify } from "@bonobo/ui";
import {
  IconFolderCode,
  IconFolder,
  IconTrash,
  IconEdit,
  IconCheck,
  IconX,
  IconSearch,
  IconGripVertical,
} from "@tabler/icons-react";
import { ModalPortal } from "@bonobo/ui";
import { useProjects } from "../../hooks/useProjects";
import { ProjectDetail } from "./ProjectDetail";
import { CreateProjectModal } from "./CreateProjectModal";

import classes from "./ProjectsView.module.css";

interface DragState {
  draggingId: string;
  startX: number;
  startY: number;
  currentY: number;
}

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
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const pendingCaptureRef = useRef<{ el: HTMLElement; pointerId: number } | null>(null);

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

  const computeDropTarget = useCallback(
    (pointerY: number): string | null => {
      const container = listRef.current;
      if (!container) return null;
      const rows = container.querySelectorAll<HTMLElement>("[data-project-id]");
      for (const row of rows) {
        const rect = row.getBoundingClientRect();
        if (pointerY >= rect.top && pointerY <= rect.bottom) {
          return row.dataset.projectId!;
        }
      }
      return null;
    },
    [],
  );

  const handleGripPointerDown = useCallback(
    (e: React.PointerEvent, projectId: string) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      pendingCaptureRef.current = { el: e.currentTarget as HTMLElement, pointerId: e.pointerId };
      setDragState({ draggingId: projectId, startX: e.clientX, startY: e.clientY, currentY: e.clientY });
      setDropTargetId(null);
    },
    [],
  );

  useEffect(() => {
    if (!dragState) return;

    const onMove = (e: PointerEvent) => {
      setDragState((prev) => prev ? { ...prev, currentY: e.clientY } : null);
      const target = computeDropTarget(e.clientY);
      setDropTargetId(target ?? null);
    };

    const onUp = async (e: PointerEvent) => {
      pendingCaptureRef.current = null;
      const dx = Math.abs(e.clientX - dragState.startX);
      const dy = Math.abs(e.clientY - dragState.startY);

      if (dx < 4 && dy < 4) {
        setDragState(null);
        setDropTargetId(null);
        return;
      }

      if (dropTargetId && dropTargetId !== dragState.draggingId) {
        const ids = projects.map((p) => p.id);
        const dragIdx = ids.indexOf(dragState.draggingId);
        const dropIdx = ids.indexOf(dropTargetId);
        if (dragIdx !== -1 && dropIdx !== -1 && dragIdx !== dropIdx) {
          ids.splice(dragIdx, 1);
          const insertIdx = dropIdx > dragIdx ? dropIdx - 1 : dropIdx;
          ids.splice(insertIdx, 0, dragState.draggingId);
          try {
            await reorder(ids);
          } catch {
            notify({ title: "Reorder failed", message: "Could not save project order", color: "red" });
          }
        }
      }
      setDragState(null);
      setDropTargetId(null);
    };

    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onUp);
    return () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onUp);
    };
  }, [dragState, dropTargetId, projects, reorder, computeDropTarget]);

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
            <div className={classes.empty}>
              <span className={classes.emptySpinner} />
            </div>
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
            <div ref={listRef} className={classes.listContent}>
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
                    data-project-id={project.id}
                    className={classes.projectRow}
                    data-selected={selectedProjectId === project.id || undefined}
                    data-deleting={deleting.has(project.id) || undefined}
                    onClick={() => setSelectedProject(project.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => e.key === "Enter" && setSelectedProject(project.id)}
                  >
                    <div
                      className={classes.gripHandle}
                      onPointerDown={(e) => handleGripPointerDown(e, project.id)}
                    >
                      <IconGripVertical size={12} />
                    </div>
                    <div className={classes.projectIcon} data-auto={project.autoDetected || undefined}>
                      {project.autoDetected ? <IconFolderCode size={16} /> : <IconFolder size={16} />}
                    </div>
                    <div className={classes.projectInfo}>
                      {renaming?.id === project.id ? (
                        <div style={{ display: "flex", gap: 4, alignItems: "center" }} onClick={(e) => e.stopPropagation()}>
                          <input
                            type="text"
                            className={classes.renameInput}
                            value={renaming.name}
                            onChange={(e) => setRenaming({ ...renaming, name: e.currentTarget.value })}
                            onKeyDown={(e) => { if (e.key === "Enter") handleRenameSubmit(); if (e.key === "Escape") setRenaming(null); }}
                            autoFocus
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
                            <Text size="xs" c="dimmed" truncate title={project.cwd}>
                              {project.cwd}
                            </Text>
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
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right: detail */}
        <div className={`${classes.detailColumn} bonobo-scrollbar-thin`}>
          {selectedProject ? (
            <ProjectDetail project={selectedProject} onRefresh={refresh} />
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
