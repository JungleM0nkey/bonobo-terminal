/**
 * Hook for project data fetching and CRUD.
 * Auto-refreshes when messageCompleteSeq fires (tool calls completed)
 * and when the projects tab gains focus.
 */

import { useCallback, useEffect, useRef } from "react";
import { useProjectStore } from "../../stores/projectStore";
import { useUIStore } from "../../stores/uiStore";
import {
  fetchProjects,
  createProject as apiCreate,
  updateProject as apiUpdate,
  deleteProject as apiDelete,
  reorderProjects as apiReorder,
} from "../../services/projectApi";

export function useProjects() {
  const projects = useProjectStore((s) => s.projects);
  const loading = useProjectStore((s) => s.loading);
  const selectedProjectId = useProjectStore((s) => s.selectedProjectId);
  const setProjects = useProjectStore((s) => s.setProjects);
  const setLoading = useProjectStore((s) => s.setLoading);
  const setSelectedProject = useProjectStore((s) => s.setSelectedProject);
  const activeRightTab = useUIStore((s) => s.activeRightTab);
  const messageCompleteSeq = useUIStore((s) => s.messageCompleteSeq);

  const mountedRef = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const data = await fetchProjects();
      setProjects(data);
    } catch {
      // silently fail — user can manually refresh
    }
  }, [setProjects]);

  // Initial load
  useEffect(() => {
    if (mountedRef.current) return;
    mountedRef.current = true;
    setLoading(true);
    refresh().finally(() => setLoading(false));
  }, [refresh, setLoading]);

  // Auto-refresh when a message completes and the projects tab is active
  useEffect(() => {
    if (messageCompleteSeq > 0 && activeRightTab === "projects") {
      refresh();
    }
  }, [messageCompleteSeq, activeRightTab, refresh]);

  const create = useCallback(
    async (data: { name: string; cwd: string; description?: string; tags?: string[] }) => {
      const project = await apiCreate(data);
      await refresh();
      setSelectedProject(project.id);
      return project;
    },
    [refresh, setSelectedProject],
  );

  const update = useCallback(
    async (id: string, patch: { name?: string; description?: string | null; tags?: string[] }) => {
      const project = await apiUpdate(id, patch);
      await refresh();
      return project;
    },
    [refresh],
  );

  const remove = useCallback(
    async (id: string) => {
      await apiDelete(id);
      if (selectedProjectId === id) setSelectedProject(null);
      await refresh();
    },
    [refresh, selectedProjectId, setSelectedProject],
  );

  const reorder = useCallback(
    async (orderedIds: string[]) => {
      const updated = await apiReorder(orderedIds);
      setProjects(updated);
    },
    [setProjects],
  );

  const selectedProject = projects.find((p) => p.id === selectedProjectId) ?? null;

  return {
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
  } as const;
}
