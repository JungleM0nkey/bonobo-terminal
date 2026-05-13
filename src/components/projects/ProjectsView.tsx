/**
 * Projects panel — two-column layout with project list (left)
 * and project detail (right).
 */

import { type MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Text, notify } from "@bonobo/ui";
import {
  IconFolderCode,
  IconFolder,
  IconX,
  IconSearch,
  IconGripVertical,
  IconCheck,
} from "@tabler/icons-react";
import { ModalPortal } from "@bonobo/ui";
import { useProjects } from "../../hooks/projects/useProjects";
import { useProjectListDnd } from "../../hooks/projects/useProjectListDnd";
import { deleteProject as apiDelete } from "../../services/projectApi";
import { ProjectDetail } from "./ProjectDetail";
import { CreateProjectModal } from "./CreateProjectModal";
import { PanelLoading } from "../shared/PanelLoading";
import { DragGhostPill, DragGhostPortal } from "../shared/DragGhost";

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

  // Bulk selection state
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [lastClickedId, setLastClickedId] = useState<string | null>(null);
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const headerCheckboxRef = useRef<HTMLInputElement>(null);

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

  // ── Bulk selection helpers ──────────────────────────────
  const exitSelectMode = useCallback(() => {
    setSelectMode(false);
    setSelectedIds(new Set());
    setLastClickedId(null);
  }, []);

  // Esc clears selection / exits select mode (only when no modal is open).
  useEffect(() => {
    if (!selectMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (bulkConfirmOpen || deleteTarget !== null || createOpen) return;
      exitSelectMode();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectMode, bulkConfirmOpen, deleteTarget, createOpen, exitSelectMode]);

  // Prune selected ids that no longer exist (e.g. after a refresh).
  // selectedIds intentionally omitted from deps — the functional updater
  // reads prev internally; including selectedIds causes infinite loop
  // because new Set(...) always produces a fresh reference.
  useEffect(() => {
    const live = new Set(projects.map((p) => p.id));
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      let drift = false;
      for (const id of prev) if (!live.has(id)) { drift = true; break; }
      if (!drift) return prev;
      const next = new Set<string>();
      for (const id of prev) if (live.has(id)) next.add(id);
      return next;
    });
  }, [projects]);

  const selectedInFiltered = useMemo(
    () => filtered.reduce((n, p) => (selectedIds.has(p.id) ? n + 1 : n), 0),
    [filtered, selectedIds],
  );
  const allFilteredSelected = filtered.length > 0 && selectedInFiltered === filtered.length;
  const someFilteredSelected = selectedInFiltered > 0 && selectedInFiltered < filtered.length;

  // Indeterminate state must be set imperatively on the DOM node.
  useEffect(() => {
    if (headerCheckboxRef.current) {
      headerCheckboxRef.current.indeterminate = someFilteredSelected;
    }
  }, [someFilteredSelected, selectMode]);

  const toggleSelectAll = useCallback(() => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const p of filtered) next.delete(p.id);
      } else {
        for (const p of filtered) next.add(p.id);
      }
      return next;
    });
  }, [allFilteredSelected, filtered]);

  const handleSelectClick = useCallback(
    (id: string, shift: boolean) => {
      if (shift && lastClickedId && lastClickedId !== id) {
        const startIdx = filtered.findIndex((p) => p.id === lastClickedId);
        const endIdx = filtered.findIndex((p) => p.id === id);
        if (startIdx >= 0 && endIdx >= 0) {
          const [lo, hi] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
          setSelectedIds((prev) => {
            const next = new Set(prev);
            for (let i = lo; i <= hi; i++) next.add(filtered[i].id);
            return next;
          });
          setLastClickedId(id);
          return;
        }
      }
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      setLastClickedId(id);
    },
    [filtered, lastClickedId],
  );

  const handleBulkDelete = useCallback(async () => {
    setBulkConfirmOpen(false);
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBulkDeleting(true);
    setDeleting((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      return next;
    });
    const results = await Promise.allSettled(ids.map((id) => apiDelete(id)));
    const failed = results.filter((r) => r.status === "rejected").length;
    const succeeded = ids.length - failed;
    // Only clear the detail pane if the actively-selected project was
    // successfully deleted — otherwise it still exists and should remain visible.
    const succeededIds = new Set(
      ids.filter((_, i) => results[i].status === "fulfilled"),
    );
    if (selectedProjectId && succeededIds.has(selectedProjectId)) {
      setSelectedProject(null);
    }
    await refresh();
    setDeleting((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.delete(id);
      return next;
    });
    exitSelectMode();
    setBulkDeleting(false);
    if (failed === 0) {
      notify({
        title: "Projects deleted",
        message: `${succeeded} project${succeeded === 1 ? "" : "s"} removed`,
      });
    } else if (succeeded === 0) {
      notify({
        title: "Delete failed",
        message: `Could not delete ${failed} project${failed === 1 ? "" : "s"}`,
        color: "red",
      });
    } else {
      notify({
        title: "Partially deleted",
        message: `${succeeded} removed, ${failed} failed`,
        color: "yellow",
      });
    }
  }, [selectedIds, selectedProjectId, refresh, setSelectedProject, exitSelectMode]);

  const selectedNamePreview = useMemo(() => {
    const names = projects
      .filter((p) => selectedIds.has(p.id))
      .map((p) => p.name);
    const head = names.slice(0, 5);
    const rest = names.length - head.length;
    return { head, rest };
  }, [projects, selectedIds]);

  const selectedCount = selectedIds.size;
  const showFilter = projects.length > 3;

  return (
    <div className={classes.container}>
      {/* Split layout */}
      <div className={classes.splitLayout}>
        {/* Left: project list */}
        <div className={classes.listColumn}>
          {loading ? (
            <PanelLoading variant="list" rows={6} rowHeight={48} />
          ) : filtered.length === 0 && projects.length === 0 ? (
            <div className={classes.empty}>
              <IconFolderCode size={28} color="var(--bonobo-color-dimmed)" />
              <Text size="xs" c="dimmed" ta="center">No projects yet</Text>
              <Text size="xs" c="dimmed" ta="center">
                Projects are auto-created when files are written
              </Text>
            </div>
          ) : (
            <>
              <div className={`${classes.listScroll} bonobo-scrollbar-thin`}>
                <div ref={containerRef} className={classes.listContent}>
                  {(showFilter || projects.length > 0) && (
                    <div className={classes.headerBar} data-select-mode={selectMode || undefined}>
                      {selectMode ? (
                        <>
                          <label className={classes.headerCheckboxLabel} title="Select all">
                            <input
                              ref={headerCheckboxRef}
                              type="checkbox"
                              className={classes.headerCheckbox}
                              checked={allFilteredSelected}
                              onChange={toggleSelectAll}
                              disabled={filtered.length === 0}
                            />
                          </label>
                          <span className={classes.headerCount}>
                            {selectedCount > 0 ? `${selectedCount} selected` : "Select"}
                          </span>
                          <button
                            type="button"
                            className={classes.headerBtn}
                            onClick={exitSelectMode}
                            disabled={bulkDeleting}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <>
                          {showFilter ? (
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
                          ) : (
                            <span className={classes.headerSpacer} />
                          )}
                          <button
                            type="button"
                            className={classes.headerBtn}
                            onClick={() => setSelectMode(true)}
                            disabled={projects.length === 0}
                          >
                            Select
                          </button>
                        </>
                      )}
                    </div>
                  )}
                  {filtered.length === 0 ? (
                    <div className={classes.empty}>
                      <Text size="xs" c="dimmed" ta="center">No matches</Text>
                    </div>
                  ) : (
                    filtered.map((project) => {
                      const isChecked = selectedIds.has(project.id);
                      const itemProps = selectMode ? {} : getItemProps(project.id);
                      const gripProps = selectMode ? {} : getGripProps(project.id);
                      return (
                        <div
                          key={project.id}
                          className={classes.projectRowWrapper}
                          data-dragging={!selectMode && dragState?.draggingId === project.id || undefined}
                        >
                          {!selectMode && dropTargetId === project.id && dragState?.draggingId !== project.id && (
                            <div className={classes.dropIndicator} />
                          )}
                          <div
                            {...itemProps}
                            className={classes.projectRow}
                            data-selected={!selectMode && selectedProjectId === project.id || undefined}
                            data-checked={selectMode && isChecked || undefined}
                            data-deleting={deleting.has(project.id) || undefined}
                            onClick={(e) => {
                              if (selectMode) {
                                handleSelectClick(project.id, e.shiftKey);
                              } else {
                                setSelectedProject(project.id);
                              }
                            }}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key !== "Enter" && e.key !== " ") return;
                              e.preventDefault();
                              if (selectMode) {
                                handleSelectClick(project.id, e.shiftKey);
                              } else {
                                setSelectedProject(project.id);
                              }
                            }}
                          >
                            {selectMode ? (
                              <div className={classes.checkboxIndicator} data-checked={isChecked || undefined}>
                                {isChecked && <IconCheck size={10} stroke={3} />}
                              </div>
                            ) : (
                              <div className={classes.gripHandle} {...gripProps}>
                                <IconGripVertical size={12} />
                              </div>
                            )}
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
                      );
                    })
                  )}
                </div>
              </div>
              {selectMode && selectedCount > 0 && (
                <div className={classes.bulkBar}>
                  <span className={classes.bulkBarCount}>
                    {selectedCount} selected
                  </span>
                  <button
                    type="button"
                    className={classes.bulkBarDanger}
                    onClick={() => setBulkConfirmOpen(true)}
                    disabled={bulkDeleting}
                  >
                    {bulkDeleting ? "Deleting…" : `Delete ${selectedCount}`}
                  </button>
                </div>
              )}
              {(() => {
                if (!dragState?.activated) return null;
                const dragged = projects.find((p) => p.id === dragState.draggingId);
                if (!dragged) return null;
                return (
                  <DragGhostPortal
                    pointer={{
                      x: dragState.currentX,
                      y: dragState.currentY,
                      offsetX: dragState.offsetX,
                      offsetY: dragState.offsetY,
                    }}
                  >
                    <DragGhostPill
                      label={dragged.name}
                      icon={
                        dragged.autoDetected ? (
                          <IconFolderCode size={14} />
                        ) : (
                          <IconFolder size={14} />
                        )
                      }
                    />
                  </DragGhostPortal>
                );
              })()}
            </>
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

      {/* Single delete confirmation modal */}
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

      {/* Bulk delete confirmation modal */}
      <ModalPortal open={bulkConfirmOpen} onClose={() => setBulkConfirmOpen(false)}>
        <div className={classes.modal}>
          <div className={classes.modalHeader}>
            <span className={classes.modalTitle}>
              Delete {selectedCount} project{selectedCount === 1 ? "" : "s"}
            </span>
            <button type="button" className={classes.modalClose} onClick={() => setBulkConfirmOpen(false)}>
              <IconX size={12} />
            </button>
          </div>
          <div className={classes.modalBody}>
            <div className={classes.modalWarning}>
              Delete the following project{selectedCount === 1 ? "" : "s"}? All tracked files and scripts will be unlinked. This cannot be undone.
            </div>
            <ul className={classes.modalList}>
              {selectedNamePreview.head.map((name) => (
                <li key={name} className={classes.modalListItem}>{name}</li>
              ))}
              {selectedNamePreview.rest > 0 && (
                <li className={classes.modalListMore}>
                  …and {selectedNamePreview.rest} more
                </li>
              )}
            </ul>
          </div>
          <div className={classes.modalActions}>
            <button type="button" className={classes.modalBtnCancel} onClick={() => setBulkConfirmOpen(false)}>
              Cancel
            </button>
            <button type="button" className={classes.modalBtnDanger} onClick={handleBulkDelete}>
              Delete {selectedCount}
            </button>
          </div>
        </div>
      </ModalPortal>
    </div>
  );
}
