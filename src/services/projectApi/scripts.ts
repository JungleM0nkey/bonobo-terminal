import {
  requestJson,
  requestList,
  requestOptional,
  requestVoid,
  requestVoidStrict,
} from "./http.js";
import type { ProjectScript, ScriptRunResult } from "./types.js";

/**
 * Resolve an absolute filesystem path to (projectId, scriptId), for opening
 * a project script from chat tool-call results. Returns null when no project
 * owns the path or no script within the owning project matches.
 */
export async function resolveScriptByPath(
  path: string,
): Promise<{ projectId: string; scriptId: string } | null> {
  return requestOptional<{ projectId: string; scriptId: string }>(
    `/api/projects/script-by-path?path=${encodeURIComponent(path)}`,
  );
}

export async function fetchProjectScripts(id: string): Promise<ProjectScript[]> {
  return requestList<ProjectScript>(`/api/projects/${id}/scripts`);
}

export async function addProjectScript(
  id: string,
  data: { name?: string; content: string; language: string },
): Promise<void> {
  await requestVoidStrict(`/api/projects/${id}/scripts`, {
    method: "POST",
    body: data,
    errorLabel: "Add script",
  });
}

export async function runProjectScript(
  projectId: string,
  scriptId: string,
): Promise<ScriptRunResult> {
  return requestJson<ScriptRunResult>(
    `/api/projects/${projectId}/scripts/${scriptId}/run`,
    { method: "POST", errorLabel: "Script run" },
  );
}

export async function updateProjectScript(
  projectId: string,
  scriptId: string,
  patch: { content?: string; name?: string },
): Promise<ProjectScript> {
  return requestJson<ProjectScript>(`/api/projects/${projectId}/scripts/${scriptId}`, {
    method: "PATCH",
    body: patch,
    errorLabel: "Update",
  });
}

export async function removeProjectScript(
  projectId: string,
  scriptId: string,
): Promise<void> {
  await requestVoid(`/api/projects/${projectId}/scripts/${scriptId}`, { method: "DELETE" });
}
