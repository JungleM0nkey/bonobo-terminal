/**
 * Single source of truth for project → scripts mappings.
 *
 * Replaces duplicated `fetchProjectScripts` calls scattered across the projects
 * panel. Consumers call `loadForProject(id)` (a no-op if data is already fresh
 * for the current `projectsUpdatedSeq`) and read `byProject.get(id)` or
 * `pathIndex(id)` for canonical-path lookups.
 *
 * Cwd resolution: `pathIndex` needs each project's `cwd` to canonicalize script
 * names against. It pulls cwd lazily from `useProjectStore.projects` so this
 * store does not duplicate the project list.
 */

import { create } from "zustand";
import { fetchProjectScripts, type ProjectScript } from "../services/projectApi";
import { canonicalPath } from "../utils/canonicalPath";
import { useProjectStore } from "./projectStore";

interface ProjectScriptsStore {
  byProject: Map<string, ProjectScript[]>;
  loading: Set<string>;
  /** Per-project memo key — bumps whenever loaded data changes. */
  loadedAtSeq: Map<string, number>;
  /** Memoized path index keyed by (projectId, scripts-array reference). */
  _pathIndexCache: WeakMap<ProjectScript[], Map<string, string>>;

  loadForProject: (projectId: string) => Promise<void>;
  pathIndex: (projectId: string) => Map<string, string>;
  invalidate: (projectId: string) => void;
}

function buildPathIndex(scripts: ProjectScript[], cwd: string | undefined): Map<string, string> {
  const map = new Map<string, string>();
  for (const script of scripts) {
    if (!script.name) continue;
    const key = canonicalPath(script.name, cwd);
    if (!key) continue;
    // Most-recently-created wins on collisions (matches server findScriptByPath).
    const existing = map.get(key);
    if (existing) {
      const existingScript = scripts.find((s) => s.id === existing);
      if (existingScript && existingScript.createdAt >= script.createdAt) continue;
    }
    map.set(key, script.id);
  }
  return map;
}

export const useProjectScriptsStore = create<ProjectScriptsStore>()((set, get) => ({
  byProject: new Map(),
  loading: new Set(),
  loadedAtSeq: new Map(),
  _pathIndexCache: new WeakMap(),

  loadForProject: async (projectId: string) => {
    const state = get();
    if (state.loading.has(projectId)) return;
    if (state.byProject.has(projectId)) return; // invalidate() to force refetch
    set({ loading: new Set(state.loading).add(projectId) });
    try {
      const scripts = await fetchProjectScripts(projectId);
      set((s) => {
        const next = new Map(s.byProject);
        next.set(projectId, scripts);
        const loadedAt = new Map(s.loadedAtSeq);
        loadedAt.set(projectId, (loadedAt.get(projectId) ?? 0) + 1);
        const loading = new Set(s.loading);
        loading.delete(projectId);
        return { byProject: next, loadedAtSeq: loadedAt, loading };
      });
    } catch {
      set((s) => {
        const loading = new Set(s.loading);
        loading.delete(projectId);
        return { loading };
      });
    }
  },

  pathIndex: (projectId: string) => {
    const state = get();
    const scripts = state.byProject.get(projectId);
    if (!scripts || scripts.length === 0) return new Map();
    const cached = state._pathIndexCache.get(scripts);
    if (cached) return cached;
    const cwd = useProjectStore.getState().projects.find((p) => p.id === projectId)?.cwd;
    const built = buildPathIndex(scripts, cwd);
    state._pathIndexCache.set(scripts, built);
    return built;
  },

  invalidate: (projectId: string) => {
    set((s) => {
      const next = new Map(s.byProject);
      next.delete(projectId);
      return { byProject: next };
    });
  },
}));

/** Test-only reset. */
export function __resetProjectScriptsStoreForTests(): void {
  useProjectScriptsStore.setState({
    byProject: new Map(),
    loading: new Set(),
    loadedAtSeq: new Map(),
    _pathIndexCache: new WeakMap(),
  });
}
