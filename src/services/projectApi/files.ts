import {
  requestJson,
  requestList,
  requestOptional,
  requestVoid,
  requestVoidStrict,
} from "./http.js";
import type { FileContent, ProjectFileWithStatus } from "./types.js";

export interface ProjectSyncResult {
  filesAdded: number;
  filesSkipped: number;
  scriptsAdded: number;
  scriptsSkipped: number;
  alreadyTracked: number;
  truncated: boolean;
}

/** Walk the project cwd and register untracked files + upsert scripts. */
export async function syncProjectFiles(
  id: string,
  scripts: boolean = true,
): Promise<ProjectSyncResult> {
  return requestJson<ProjectSyncResult>(`/api/projects/${id}/sync`, {
    method: "POST",
    body: { scripts },
    errorLabel: "Sync project",
  });
}

export async function fetchProjectFiles(id: string): Promise<ProjectFileWithStatus[]> {
  return requestList<ProjectFileWithStatus>(`/api/projects/${id}/files`);
}

export async function addFileToProject(id: string, path: string): Promise<void> {
  await requestVoidStrict(`/api/projects/${id}/files`, {
    method: "POST",
    body: { path },
    errorLabel: "Add file",
  });
}

export async function removeProjectFile(projectId: string, fileId: string): Promise<void> {
  await requestVoid(`/api/projects/${projectId}/files/${fileId}`, { method: "DELETE" });
}

export async function fetchFileContent(
  projectId: string,
  fileId: string,
): Promise<FileContent | null> {
  return requestOptional<FileContent>(`/api/projects/${projectId}/files/${fileId}/content`);
}

export async function saveFileContent(
  projectId: string,
  fileId: string,
  content: string,
): Promise<void> {
  await requestVoidStrict(`/api/projects/${projectId}/files/${fileId}/content`, {
    method: "PUT",
    body: { content },
    errorLabel: "Save",
  });
}
