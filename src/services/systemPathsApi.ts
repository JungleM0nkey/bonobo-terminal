import { apiFetch } from "./api.js";

/**
 * Runtime-configurable path status. `modelsDirSource` tells the UI whether
 * the value is coming from the $MODELS_DIR env var, from the user-configured
 * paths.json, or the $HOME/models default. `modelsDirLocked=true` is set
 * only when the env var wins — UI should then suppress the Change button.
 */
export interface PathsStatus {
  modelsDir: string;
  modelsDirSource: "env" | "config" | "default";
  modelsDirLocked: boolean;
}

export async function apiGetPaths(): Promise<PathsStatus> {
  const res = await apiFetch("/api/system/paths");
  if (!res.ok) throw new Error(`GET /api/system/paths → ${res.status}`);
  return (await res.json()) as PathsStatus;
}

// Shared in-flight promise so multiple `SavePathStrip` instances mounted in
// simultaneously-rendered Tabs.Panel nodes (Radix keeps all panels in the DOM)
// only fire one network request. Invalidated on apiSetModelsDir or by calling
// invalidatePathsCache().
let _pathsCache: Promise<PathsStatus> | null = null;

export function getPathsStatusShared(): Promise<PathsStatus> {
  if (!_pathsCache) {
    _pathsCache = apiGetPaths().catch((err) => {
      _pathsCache = null;
      throw err;
    });
  }
  return _pathsCache;
}

export function invalidatePathsCache(next?: PathsStatus): void {
  _pathsCache = next ? Promise.resolve(next) : null;
}

export class SetModelsDirError extends Error {
  readonly code: string;
  constructor(message: string, code: string) {
    super(message);
    this.code = code;
    this.name = "SetModelsDirError";
  }
}

export async function apiSetModelsDir(modelsDir: string): Promise<PathsStatus> {
  const res = await apiFetch("/api/system/paths/models-dir", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ modelsDir }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    throw new SetModelsDirError(body.error ?? `HTTP ${res.status}`, body.code ?? "unknown");
  }
  const next = (await res.json()) as PathsStatus;
  invalidatePathsCache(next);
  return next;
}
