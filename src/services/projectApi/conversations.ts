import { requestList, requestVoid, requestVoidStrict } from "./http.js";
import type { ProjectConversation, ProjectSummary } from "./types.js";

export async function fetchProjectConversations(id: string): Promise<ProjectConversation[]> {
  return requestList<ProjectConversation>(`/api/projects/${id}/conversations`);
}

/** Reverse lookup: get all projects linked to a conversation. */
export async function fetchConversationProjects(
  conversationId: string,
): Promise<ProjectSummary[]> {
  return requestList<ProjectSummary>(`/api/projects/by-conversation/${conversationId}`);
}

export async function linkConversation(
  projectId: string,
  conversationId: string,
): Promise<void> {
  await requestVoidStrict(`/api/projects/${projectId}/conversations`, {
    method: "POST",
    body: { conversationId },
    errorLabel: "Link",
  });
}

export async function unlinkConversation(
  projectId: string,
  conversationId: string,
): Promise<void> {
  await requestVoid(
    `/api/projects/${projectId}/conversations/${conversationId}`,
    { method: "DELETE" },
  );
}
