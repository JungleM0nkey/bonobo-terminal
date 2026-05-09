import {
  AuthorAvatarSchema,
  RepoDetailSchema,
  RepoTreeResponseSchema,
  type AuthorAvatar,
  type RepoDetail,
  type RepoTreeFile,
} from "@bonobo/shared-schemas";
import { getJson, splitRepoId, type PortalResult } from "./http.js";

export async function apiGetRepo(repoId: string): Promise<PortalResult<RepoDetail>> {
  const [owner, repo] = splitRepoId(repoId);
  return getJson(
    `/api/models/repo/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    RepoDetailSchema,
  );
}

export async function apiGetRepoTree(
  repoId: string,
  rev?: string,
): Promise<PortalResult<RepoTreeFile[]>> {
  const [owner, repo] = splitRepoId(repoId);
  const qs = rev ? `?rev=${encodeURIComponent(rev)}` : "";
  return getJson(
    `/api/models/repo/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tree${qs}`,
    RepoTreeResponseSchema,
  );
}

export async function apiGetAuthor(author: string): Promise<PortalResult<AuthorAvatar>> {
  return getJson(
    `/api/models/author/${encodeURIComponent(author)}`,
    AuthorAvatarSchema,
  );
}
