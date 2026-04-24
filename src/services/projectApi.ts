/**
 * Frontend API service for project management.
 */

import { apiFetch, fetchJson } from "./api";

// ---------------------------------------------------------------------------
// Types (mirror server-side shapes)
// ---------------------------------------------------------------------------

export interface ProjectSummary {
  id: string;
  name: string;
  cwd: string;
  description: string | null;
  tags: string[];
  autoDetected: boolean;
  createdAt: number;
  updatedAt: number;
  fileCount: number;
  scriptCount: number;
  conversationCount: number;
  languageCounts: Record<string, number>;
}

export interface Project {
  id: string;
  name: string;
  cwd: string;
  description: string | null;
  tags: string[];
  autoDetected: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ProjectFileWithStatus {
  id: string;
  projectId: string;
  path: string;
  relativePath: string;
  language: string | null;
  addedAt: number;
  sourceTool: "write_file" | "run_code" | "exec_script" | "manual";
  exists: boolean;
  sizeBytes: number | null;
}

export interface ProjectScript {
  id: string;
  projectId: string;
  name: string | null;
  content: string;
  language: string;
  lastRunAt: number | null;
  lastExitCode: number | null;
  createdAt: number;
  conversationId: string | null;
}

export interface ProjectConversation {
  projectId: string;
  conversationId: string;
  linkedAt: number;
}

export interface FileContent {
  content: string;
  language: string | null;
  path: string;
  relativePath: string;
}

export interface ScriptRunResult {
  output: string;
  exitCode: number;
}

export interface DirListResult {
  path: string;
  dirs: string[];
}

// ---------------------------------------------------------------------------
// API calls
// ---------------------------------------------------------------------------

export async function fetchDirectories(path: string): Promise<DirListResult> {
  return (await fetchJson<DirListResult>(`/api/projects/list-dirs?path=${encodeURIComponent(path)}`)) ?? { path, dirs: [] };
}

export async function fetchProjects(): Promise<ProjectSummary[]> {
  return (await fetchJson<ProjectSummary[]>("/api/projects")) ?? [];
}

export async function createProject(data: { name: string; cwd: string; description?: string; tags?: string[] }): Promise<Project> {
  const res = await apiFetch("/api/projects", {
    method: "POST",
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error(`Create failed: ${res.status}`);
  return res.json();
}

export async function updateProject(id: string, patch: { name?: string; description?: string | null; tags?: string[] }): Promise<Project> {
  const res = await apiFetch(`/api/projects/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`Update failed: ${res.status}`);
  return res.json();
}

export async function deleteProject(id: string): Promise<void> {
  await apiFetch(`/api/projects/${id}`, { method: "DELETE" });
}

export async function reorderProjects(orderedIds: string[]): Promise<ProjectSummary[]> {
  const res = await apiFetch("/api/projects/reorder", {
    method: "PATCH",
    body: JSON.stringify({ orderedIds }),
  });
  if (!res.ok) throw new Error(`Reorder failed: ${res.status}`);
  return res.json();
}

export async function fetchProjectFiles(id: string): Promise<ProjectFileWithStatus[]> {
  return (await fetchJson<ProjectFileWithStatus[]>(`/api/projects/${id}/files`)) ?? [];
}

export async function addFileToProject(id: string, path: string): Promise<void> {
  const res = await apiFetch(`/api/projects/${id}/files`, {
    method: "POST",
    body: JSON.stringify({ path }),
  });
  if (!res.ok) throw new Error(`Add file failed: ${res.status}`);
}

export async function removeProjectFile(projectId: string, fileId: string): Promise<void> {
  await apiFetch(`/api/projects/${projectId}/files/${fileId}`, { method: "DELETE" });
}

export async function fetchFileContent(projectId: string, fileId: string): Promise<FileContent | null> {
  return fetchJson<FileContent>(`/api/projects/${projectId}/files/${fileId}/content`);
}

export async function saveFileContent(projectId: string, fileId: string, content: string): Promise<void> {
  const res = await apiFetch(`/api/projects/${projectId}/files/${fileId}/content`, {
    method: "PUT",
    body: JSON.stringify({ content }),
  });
  if (!res.ok) throw new Error(`Save failed: ${res.status}`);
}

/**
 * Resolve an absolute filesystem path to (projectId, scriptId), for opening
 * a project script from chat tool-call results. Returns null when no project
 * owns the path or no script within the owning project matches.
 */
export async function resolveScriptByPath(
  path: string,
): Promise<{ projectId: string; scriptId: string } | null> {
  return fetchJson<{ projectId: string; scriptId: string }>(
    `/api/projects/script-by-path?path=${encodeURIComponent(path)}`,
  );
}

export async function fetchProjectScripts(id: string): Promise<ProjectScript[]> {
  return (await fetchJson<ProjectScript[]>(`/api/projects/${id}/scripts`)) ?? [];
}

export async function addProjectScript(id: string, data: { name?: string; content: string; language: string }): Promise<void> {
  const res = await apiFetch(`/api/projects/${id}/scripts`, {
    method: "POST",
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error(`Add script failed: ${res.status}`);
}

export async function runProjectScript(projectId: string, scriptId: string): Promise<ScriptRunResult> {
  const res = await apiFetch(`/api/projects/${projectId}/scripts/${scriptId}/run`, { method: "POST" });
  if (!res.ok) throw new Error(`Script run failed: ${res.status}`);
  return res.json();
}

export async function updateProjectScript(projectId: string, scriptId: string, patch: { content?: string; name?: string }): Promise<ProjectScript> {
  const res = await apiFetch(`/api/projects/${projectId}/scripts/${scriptId}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`Update failed: ${res.status}`);
  return res.json();
}

export async function removeProjectScript(projectId: string, scriptId: string): Promise<void> {
  await apiFetch(`/api/projects/${projectId}/scripts/${scriptId}`, { method: "DELETE" });
}

export async function fetchProjectConversations(id: string): Promise<ProjectConversation[]> {
  return (await fetchJson<ProjectConversation[]>(`/api/projects/${id}/conversations`)) ?? [];
}

/** Reverse lookup: get all projects linked to a conversation. */
export async function fetchConversationProjects(conversationId: string): Promise<ProjectSummary[]> {
  return (await fetchJson<ProjectSummary[]>(`/api/projects/by-conversation/${conversationId}`)) ?? [];
}

export async function linkConversation(projectId: string, conversationId: string): Promise<void> {
  const res = await apiFetch(`/api/projects/${projectId}/conversations`, {
    method: "POST",
    body: JSON.stringify({ conversationId }),
  });
  if (!res.ok) throw new Error(`Link failed: ${res.status}`);
}

export async function unlinkConversation(projectId: string, conversationId: string): Promise<void> {
  await apiFetch(`/api/projects/${projectId}/conversations/${conversationId}`, { method: "DELETE" });
}

/** Open a directory in the OS file manager. */
export async function openFolderInExplorer(path: string): Promise<void> {
  await apiFetch("/api/system/open-folder", {
    method: "POST",
    body: JSON.stringify({ path }),
  });
}
