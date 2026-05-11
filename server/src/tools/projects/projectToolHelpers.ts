/**
 * Shared helpers for the project-management tool family.
 * Centralizes "resolve the project this tool is operating on" logic so each
 * handler stays a thin shim over projectStore + filesystem ops.
 */

import { isAbsolute, resolve as pathResolve } from "path";
import {
  getProject,
  listProjects,
  getProjectScript,
  getProjectScriptByName,
  getProjectFile,
  getProjectFileByPath,
  type Project,
  type ProjectScript,
  type ProjectFile,
} from "../../services/stores/projectStore.js";
import { getSessionState } from "../../services/sessionState.js";

/**
 * Resolve which project a project-management tool should operate on.
 *
 * Priority:
 *   1. Explicit `project_id` argument
 *   2. Explicit `project_name` argument (case-insensitive)
 *   3. The session's linked project (`session.getProjectId()`)
 *
 * Returns `{ project, error }`. When `error` is set, return it from the
 * handler — the model gets a clear message about why no project was found.
 */
export function resolveTargetProject(
  args: Record<string, unknown>,
  convId: string,
): { project: Project | null; error: string | null } {
  const explicitId = typeof args.project_id === "string" && args.project_id.length > 0
    ? args.project_id
    : undefined;
  const explicitName = typeof args.project_name === "string" && args.project_name.length > 0
    ? args.project_name
    : undefined;

  if (explicitId) {
    const project = getProject(explicitId);
    if (!project) {
      return {
        project: null,
        error: `Project with id "${explicitId}" not found. Use get_project_info or list available projects first.`,
      };
    }
    return { project, error: null };
  }

  if (explicitName) {
    const all = listProjects();
    const project = all.find((p) => p.name.toLowerCase() === explicitName.toLowerCase()) ?? null;
    if (!project) {
      return {
        project: null,
        error: `Project named "${explicitName}" not found. Available: ${all.map((p) => p.name).join(", ") || "(none)"}.`,
      };
    }
    return { project, error: null };
  }

  const sessionProjectId = getSessionState(convId).getProjectId();
  if (sessionProjectId) {
    const project = getProject(sessionProjectId);
    if (project) return { project, error: null };
  }

  return {
    project: null,
    error: "No project is linked to this conversation. Pass project_id or project_name, or link a project first.",
  };
}

/** Resolve a path argument relative to the project cwd when not already absolute. */
export function resolveProjectPath(project: Project, path: string): string {
  return isAbsolute(path) ? path : pathResolve(project.cwd, path);
}

/** Compute the cwd-relative path; returns the original abs path when it escapes the cwd. */
export function projectRelativePath(project: Project, absPath: string): string {
  const cwd = project.cwd.endsWith("/") ? project.cwd : `${project.cwd}/`;
  if (absPath === project.cwd) return "";
  if (absPath.startsWith(cwd)) return absPath.slice(cwd.length);
  return absPath;
}

/**
 * Resolve a project script from args (`script_id` OR `current_name`) and
 * verify it belongs to the given project. Centralizes the 3-way duplication
 * across renameProjectScript / updateProjectScript / deleteProjectScript.
 */
export function resolveProjectScript(
  args: Record<string, unknown>,
  project: Project,
): { script: ProjectScript | null; error: string | null } {
  const scriptId = typeof args.script_id === "string" && args.script_id.length > 0
    ? args.script_id
    : undefined;
  const currentName = typeof args.current_name === "string" && args.current_name.length > 0
    ? args.current_name
    : undefined;

  if (scriptId) {
    const script = getProjectScript(scriptId);
    if (script && script.projectId !== project.id) {
      return { script: null, error: `Script "${scriptId}" does not belong to project "${project.name}".` };
    }
    if (!script) return { script: null, error: `Script not found in project "${project.name}".` };
    return { script, error: null };
  }

  if (currentName) {
    const script = getProjectScriptByName(project.id, currentName);
    if (!script) return { script: null, error: `Script "${currentName}" not found in project "${project.name}".` };
    return { script, error: null };
  }

  return { script: null, error: "Pass script_id or current_name." };
}

/**
 * Resolve a project file from args (`file_id` OR a path-bearing key) and
 * verify it belongs to the given project. Centralizes the duplication across
 * moveProjectFile / untrackProjectFile / deleteProjectFile.
 *
 * `pathArgKey` lets `moveProjectFile` use `current_path` while the others use
 * `path`.
 */
export function resolveProjectFile(
  args: Record<string, unknown>,
  project: Project,
  pathArgKey: string = "path",
): { file: ProjectFile | null; error: string | null } {
  const fileId = typeof args.file_id === "string" && args.file_id.length > 0
    ? args.file_id
    : undefined;
  const pathRaw = typeof args[pathArgKey] === "string" && (args[pathArgKey] as string).length > 0
    ? args[pathArgKey] as string
    : undefined;

  if (fileId) {
    const file = getProjectFile(fileId);
    if (file && file.projectId !== project.id) {
      return { file: null, error: `File "${fileId}" does not belong to project "${project.name}".` };
    }
    if (!file) return { file: null, error: `File not tracked in project "${project.name}".` };
    return { file, error: null };
  }

  if (pathRaw) {
    const abs = resolveProjectPath(project, pathRaw);
    const file = getProjectFileByPath(project.id, abs);
    if (!file) return { file: null, error: `File "${pathRaw}" not tracked in project "${project.name}".` };
    return { file, error: null };
  }

  return { file: null, error: `Pass file_id or ${pathArgKey}.` };
}
