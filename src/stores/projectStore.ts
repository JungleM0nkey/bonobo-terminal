/**
 * Zustand store for project state.
 * Server is the source of truth — no Dexie persistence needed.
 */

import { create } from "zustand";
import type { ProjectSummary } from "../services/projectApi";

interface ProjectStore {
  projects: ProjectSummary[];
  loading: boolean;
  selectedProjectId: string | null;

  setProjects: (projects: ProjectSummary[]) => void;
  setLoading: (loading: boolean) => void;
  setSelectedProject: (id: string | null) => void;
}

export const useProjectStore = create<ProjectStore>()((set) => ({
  projects: [],
  loading: false,
  selectedProjectId: null,

  setProjects: (projects) => set({ projects }),
  setLoading: (loading) => set({ loading }),
  setSelectedProject: (id) => set({ selectedProjectId: id }),
}));
