import { requestJson, requestList, requestVoid } from "./http.js";
import type { Project, ProjectSummary } from "./types.js";

export async function fetchProjects(): Promise<ProjectSummary[]> {
  return requestList<ProjectSummary>("/api/projects");
}

export async function createProject(data: {
  name: string;
  cwd: string;
  description?: string;
  tags?: string[];
}): Promise<Project> {
  return requestJson<Project>("/api/projects", {
    method: "POST",
    body: data,
    errorLabel: "Create",
  });
}

export async function updateProject(
  id: string,
  patch: { name?: string; description?: string | null; tags?: string[] },
): Promise<Project> {
  return requestJson<Project>(`/api/projects/${id}`, {
    method: "PATCH",
    body: patch,
    errorLabel: "Update",
  });
}

export async function deleteProject(id: string): Promise<void> {
  await requestVoid(`/api/projects/${id}`, { method: "DELETE" });
}

export async function reorderProjects(orderedIds: string[]): Promise<ProjectSummary[]> {
  return requestJson<ProjectSummary[]>("/api/projects/reorder", {
    method: "PATCH",
    body: { orderedIds },
    errorLabel: "Reorder",
  });
}

/**
 * Re-anchor a project to a new working directory.
 * When `moveDirectory` is true the old cwd is `mv`-ed to the new path on disk;
 * otherwise the destination is auto-created (mirrors project creation).
 */
export async function moveProjectCwd(
  id: string,
  cwd: string,
  moveDirectory: boolean = false,
): Promise<Project> {
  return requestJson<Project>(`/api/projects/${id}/move-cwd`, {
    method: "POST",
    body: { cwd, moveDirectory },
    errorLabel: "Move project",
  });
}
