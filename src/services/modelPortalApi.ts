import { apiFetch, getAuthToken } from "./api.js";
import type {
  DownloadProgress,
  HFSearchResult,
  InstalledModel,
  TokenHint,
  UpdateStatus,
} from "../types/modelPortal.js";

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** Wraps a Response, extracts the optional token hint header, and parses JSON. */
async function withHint<T>(res: Response): Promise<{ data: T; tokenHint: TokenHint | null }> {
  const raw = res.headers.get("X-Portal-Needs-Token");
  const tokenHint: TokenHint | null =
    raw === "needs-token" || raw === "gated" || raw === "ratelimit" ? raw : null;

  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    const err = new Error((body as { error?: string }).error ?? `HTTP ${res.status}`);
    (err as Error & { tokenHint: TokenHint | null }).tokenHint = tokenHint;
    throw err;
  }

  const data = (await res.json()) as T;
  return { data, tokenHint };
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

export interface SearchParams {
  q?: string;
  sort?: string;
  limit?: number;
  cursor?: string;
}

export interface SearchResponse {
  results: HFSearchResult[];
  nextCursor?: string;
}

export async function apiSearch(
  params: SearchParams
): Promise<{ data: SearchResponse; tokenHint: TokenHint | null }> {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.sort) qs.set("sort", params.sort);
  if (params.limit !== undefined) qs.set("limit", String(params.limit));
  if (params.cursor) qs.set("cursor", params.cursor);
  const res = await apiFetch(`/api/models/search?${qs}`);
  return withHint<SearchResponse>(res);
}

// ---------------------------------------------------------------------------
// Repo
// ---------------------------------------------------------------------------

export interface RepoDetail {
  id: string;
  author: string;
  downloads: number;
  likes: number;
  tags: string[];
  lastModified: string;
  gated: false | "auto" | "manual";
  siblings: { rfilename: string; size?: number }[];
  description?: string;
}

export async function apiGetRepo(
  repoId: string
): Promise<{ data: RepoDetail; tokenHint: TokenHint | null }> {
  const [owner, ...rest] = repoId.split("/");
  const repo = rest.join("/");
  const res = await apiFetch(`/api/models/repo/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`);
  return withHint<RepoDetail>(res);
}

export interface RepoTreeFile {
  rfilename: string;
  size?: number;
  lfs?: { sha256: string; size: number; pointerSize: number };
}

export async function apiGetRepoTree(
  repoId: string,
  rev?: string
): Promise<{ data: RepoTreeFile[]; tokenHint: TokenHint | null }> {
  const [owner, ...rest] = repoId.split("/");
  const repo = rest.join("/");
  const qs = rev ? `?rev=${encodeURIComponent(rev)}` : "";
  const res = await apiFetch(
    `/api/models/repo/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tree${qs}`
  );
  return withHint<RepoTreeFile[]>(res);
}

// ---------------------------------------------------------------------------
// Inspect
// ---------------------------------------------------------------------------

export interface InspectResponse {
  repoId: string;
  filename: string;
  metadata: import("../types/modelPortal.js").GGUFMetadata;
  suggestedPreset: import("../types/modelPortal.js").HFPreset;
  mmprojCandidates: string[];
}

export async function apiInspect(
  repoId: string,
  filename: string
): Promise<{ data: InspectResponse; tokenHint: TokenHint | null }> {
  const qs = new URLSearchParams({ repoId, filename });
  const res = await apiFetch(`/api/models/inspect?${qs}`);
  return withHint<InspectResponse>(res);
}

// ---------------------------------------------------------------------------
// Download
// ---------------------------------------------------------------------------

export interface StartDownloadInput {
  repoId: string;
  filename: string;
  commitSha?: string;
  includeMmproj?: boolean;
}

export interface StartDownloadResponse {
  bundleId: string;
  /** downloadManager IDs for every part enqueued (split + optional mmproj). */
  downloadIds?: string[];
  /** Backend sets this to `true` when a vision sibling is present but the
   *  caller did not specify `includeMmproj`. The UI then shows a confirmation
   *  modal and re-issues the download with an explicit choice. */
  mmprojPrompt?: boolean;
}

export async function apiStartDownload(
  input: StartDownloadInput
): Promise<{ data: StartDownloadResponse; tokenHint: TokenHint | null }> {
  const res = await apiFetch("/api/models/download", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return withHint<StartDownloadResponse>(res);
}

export async function apiPauseDownload(
  bundleId: string
): Promise<{ data: unknown; tokenHint: TokenHint | null }> {
  const res = await apiFetch(`/api/models/download/${encodeURIComponent(bundleId)}/pause`, {
    method: "POST",
  });
  return withHint<unknown>(res);
}

export async function apiResumeDownload(
  bundleId: string
): Promise<{ data: unknown; tokenHint: TokenHint | null }> {
  const res = await apiFetch(`/api/models/download/${encodeURIComponent(bundleId)}/resume`, {
    method: "POST",
  });
  return withHint<unknown>(res);
}

export async function apiCancelDownload(
  bundleId: string
): Promise<{ data: unknown; tokenHint: TokenHint | null }> {
  const res = await apiFetch(`/api/models/download/${encodeURIComponent(bundleId)}`, {
    method: "DELETE",
  });
  return withHint<unknown>(res);
}

// ---------------------------------------------------------------------------
// SSE progress stream
// ---------------------------------------------------------------------------

export interface ProgressCallbacks {
  onProgress: (progress: DownloadProgress) => void;
  onVerifying: (progress: DownloadProgress) => void;
  onComplete: (progress: DownloadProgress) => void;
  onError: (error: string, progress?: DownloadProgress) => void;
  /**
   * Fires EXACTLY ONCE when the stream is definitively done, regardless of
   * whether it ended via complete/error/abort/network-failure. Store owners
   * hang their sseCtrls-map cleanup off this hook so the Map entry doesn't
   * leak when a pre-SSE network error short-circuits before any terminal
   * event frame arrives.
   */
  onCleanup?: () => void;
}

/**
 * Opens an SSE stream for a bundle's download progress.
 * Returns an AbortController — call `.abort()` to close the stream.
 * Uses ReadableStream + TextDecoder (no EventSource) to match the pattern
 * established by downloadService.ts.
 */
export function apiStreamProgress(
  bundleId: string,
  callbacks: ProgressCallbacks
): AbortController {
  const controller = new AbortController();
  const token = getAuthToken();

  // Single-shot guard so the cleanup callback can never fire more than once,
  // even if multiple exit paths race.
  let cleanedUp = false;
  const runCleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    callbacks.onCleanup?.();
  };

  fetch(`/api/models/download/${encodeURIComponent(bundleId)}/progress`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal: controller.signal,
  })
    .then(async (res) => {
      if (!res.ok || !res.body) {
        callbacks.onError(`SSE connection failed: HTTP ${res.status}`);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let currentEvent = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (line.startsWith("event: ")) {
            currentEvent = line.slice(7).trim();
            continue;
          }
          if (!line.startsWith("data: ")) continue;

          const raw = line.slice(6).trim();
          if (!raw) continue;

          try {
            const parsed = JSON.parse(raw) as DownloadProgress;
            const evt = currentEvent || parsed.status;

            if (evt === "complete" || parsed.status === "complete") {
              callbacks.onComplete(parsed);
              controller.abort();
              return;
            }
            if (evt === "error" || parsed.status === "error") {
              callbacks.onError(parsed.error ?? "Download error", parsed);
              controller.abort();
              return;
            }
            if (evt === "verifying" || parsed.status === "verifying") {
              callbacks.onVerifying(parsed);
            } else {
              callbacks.onProgress(parsed);
            }
            currentEvent = "";
          } catch (e) {
            console.debug("[modelPortalApi] malformed SSE:", e);
          }
        }
      }
    })
    .catch((err: unknown) => {
      // Previously the AbortError short-circuit returned WITHOUT firing any
      // callback, so the store's sseCtrls entry never got cleaned up if the
      // fetch was aborted before any SSE frame arrived. Now we always run
      // onCleanup via the finally handler regardless of the catch path.
      if (err instanceof Error && err.name === "AbortError") return;
      callbacks.onError(err instanceof Error ? err.message : "Stream error");
    })
    .finally(() => {
      // Always fire onCleanup exactly once. Covers every exit path:
      //   - complete frame received
      //   - error frame received
      //   - manual abort via cancelDownload
      //   - pre-SSE network failure (fetch rejected)
      //   - mid-stream connection reset (done: true without terminal event)
      //   - non-OK HTTP response
      runCleanup();
    });

  return controller;
}

// ---------------------------------------------------------------------------
// Installed models
// ---------------------------------------------------------------------------

export async function apiListInstalled(): Promise<{
  data: InstalledModel[];
  tokenHint: TokenHint | null;
}> {
  const res = await apiFetch("/api/models/installed");
  return withHint<InstalledModel[]>(res);
}

export async function apiDeleteInstalled(
  repoId: string,
  filename: string
): Promise<{ data: unknown; tokenHint: TokenHint | null }> {
  const [owner, ...rest] = repoId.split("/");
  const repo = rest.join("/");
  const res = await apiFetch(
    `/api/models/installed/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(filename)}`,
    { method: "DELETE" }
  );
  return withHint<unknown>(res);
}

export async function apiScanDir(): Promise<{
  data: { adopted: number; orphans: string[] };
  tokenHint: TokenHint | null;
}> {
  const res = await apiFetch("/api/models/scan", { method: "POST" });
  return withHint<{ adopted: number; orphans: string[] }>(res);
}

// ---------------------------------------------------------------------------
// Updates
// ---------------------------------------------------------------------------

export async function apiGetUpdates(): Promise<{
  data: UpdateStatus[];
  tokenHint: TokenHint | null;
}> {
  const res = await apiFetch("/api/models/updates");
  return withHint<UpdateStatus[]>(res);
}

export async function apiCheckUpdates(force = false): Promise<{
  data: UpdateStatus[];
  tokenHint: TokenHint | null;
}> {
  const qs = force ? "?force=1" : "";
  const res = await apiFetch(`/api/models/updates/check${qs}`, { method: "POST" });
  return withHint<UpdateStatus[]>(res);
}

// ---------------------------------------------------------------------------
// HF token management
// ---------------------------------------------------------------------------

export interface TokenStatus {
  configured: boolean;
  valid: boolean | null;
  username: string | null;
}

export async function apiTokenStatus(): Promise<{
  data: TokenStatus;
  tokenHint: TokenHint | null;
}> {
  const res = await apiFetch("/api/models/hf-token/status");
  return withHint<TokenStatus>(res);
}

export async function apiSetToken(token: string): Promise<{
  data: unknown;
  tokenHint: TokenHint | null;
}> {
  const res = await apiFetch("/api/models/hf-token", {
    method: "PUT",
    body: JSON.stringify({ token }),
  });
  return withHint<unknown>(res);
}

export async function apiDeleteToken(): Promise<{
  data: unknown;
  tokenHint: TokenHint | null;
}> {
  const res = await apiFetch("/api/models/hf-token", { method: "DELETE" });
  return withHint<unknown>(res);
}
