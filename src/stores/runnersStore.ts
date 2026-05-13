import { create } from "zustand";

export type RunnerStatus = "starting" | "running" | "exited" | "crashed";

export interface RunnerSnapshot {
  rid: string;
  configId: string;
  port: number;
  status: RunnerStatus;
  startedAt: number;
  exitCode?: number;
  errorReason?: string;
  previewToken: string;
}

interface State {
  byProject: Record<string, Record<string, RunnerSnapshot>>;
  upsertRunner: (projectId: string, r: RunnerSnapshot) => void;
  setStatus: (projectId: string, rid: string, status: RunnerStatus, extra?: Partial<RunnerSnapshot>) => void;
  removeRunner: (projectId: string, rid: string) => void;
  setAllForProject: (projectId: string, runners: RunnerSnapshot[]) => void;
}

export const useRunnersStore = create<State>((set) => ({
  byProject: {},
  upsertRunner(projectId, r) {
    set((s) => ({
      byProject: { ...s.byProject, [projectId]: { ...(s.byProject[projectId] ?? {}), [r.rid]: r } },
    }));
  },
  setStatus(projectId, rid, status, extra) {
    set((s) => {
      const cur = s.byProject[projectId]?.[rid];
      if (!cur) return s;
      return {
        byProject: {
          ...s.byProject,
          [projectId]: { ...s.byProject[projectId], [rid]: { ...cur, ...extra, status } },
        },
      };
    });
  },
  removeRunner(projectId, rid) {
    set((s) => {
      const proj = { ...(s.byProject[projectId] ?? {}) };
      delete proj[rid];
      return { byProject: { ...s.byProject, [projectId]: proj } };
    });
  },
  setAllForProject(projectId, runners) {
    set((s) => ({
      byProject: { ...s.byProject, [projectId]: Object.fromEntries(runners.map((r) => [r.rid, r])) },
    }));
  },
}));
