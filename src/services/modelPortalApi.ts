import { apiFetch, getAuthToken } from "./api.js";
import { z } from "zod";
import {
  AuthorAvatarSchema,
  DownloadProgressSchema,
  HFSearchResponseSchema,
  InspectResponseSchema,
  InstalledModelListSchema,
  RepoDetailSchema,
  RepoTreeResponseSchema,
  ScanResponseSchema,
  StartDownloadResponseSchema,
  TokenHintSchema,
  TokenStatusSchema,
  UpdateStatusListSchema,
  type AuthorAvatar,
  type DownloadProgress,
  type HFSearchResult,
  type InstalledModel,
  type RepoDetail,
  type RepoTreeFile,
  type InspectResponse,
  type ScanResponse,
  type StartDownloadResponse,
  type TokenHint,
  type TokenStatus,
  type UpdateStatus,
} from "@bonobo/shared-schemas";

// ---------------------------------------------------------------------------
// Re-export types so existing consumers (`src/stores/modelsStore.ts`, modal
// components, etc.) keep their import surface intact while the single source
// of truth moves to @bonobo/shared-schemas.
// ---------------------------------------------------------------------------
export type {
  AuthorAvatar,
  DownloadProgress,
  HFSearchResult,
  InstalledModel,
  RepoDetail,
  RepoTreeFile,
  InspectResponse,
  StartDownloadResponse,
  TokenHint,
  TokenStatus,
  UpdateStatus,
};

// ---------------------------------------------------------------------------
// PortalError — first-class error class for every failure path out of the
// modelPortal client. `kind` is a discriminator the store branches on to
// decide whether to open the HF-token modal, surface a shape-drift banner,
// or render a generic toast.
//
// Silent `console.error` + swallow is explicitly the anti-pattern Cluster C
// prevents — every catch site that reaches the UI inspects `kind` and routes
// accordingly.
// ---------------------------------------------------------------------------

export type PortalErrorKind =
  | "shape-drift"
  | "needs-token"
  | "gated"
  | "ratelimit"
  | "http-error"
  | "network";

export class PortalError extends Error {
  readonly kind: PortalErrorKind;
  readonly endpoint: string;
  readonly detail: string;
  readonly status?: number;
  /**
   * Preserved for legacy callers. The store's older `try/catch` branches read
   * `err.tokenHint` directly — keep it populated on the auth-error kinds so
   * those call sites keep working during the migration.
   */
  readonly tokenHint: TokenHint | null;

  constructor(init: {
    kind: PortalErrorKind;
    endpoint: string;
    detail: string;
    status?: number;
    tokenHint?: TokenHint | null;
  }) {
    super(`${init.kind} @ ${init.endpoint}: ${init.detail}`);
    this.name = "PortalError";
    this.kind = init.kind;
    this.endpoint = init.endpoint;
    this.detail = init.detail;
    this.status = init.status;
    // Auth-error kinds populate tokenHint automatically so legacy store
    // branches that still read `err.tokenHint` keep behaving.
    this.tokenHint =
      init.tokenHint ??
      (init.kind === "needs-token" || init.kind === "gated" || init.kind === "ratelimit"
        ? (init.kind as TokenHint)
        : null);
  }
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function pathnameOf(url: string): string {
  try {
    return new URL(url, window.location.origin).pathname;
  } catch {
    return url;
  }
}

/**
 * Wraps a Response, extracts the optional token hint header, and validates
 * the JSON body against the passed schema. On shape drift throws
 * `PortalError{kind:"shape-drift"}`; on HTTP failure throws
 * `PortalError{kind:"needs-token"|"gated"|"ratelimit"|"http-error"}`.
 *
 * The schema parameter replaces the previous `<T>` type argument — types are
 * now inferred from the schema so the wire-level shape and the frontend
 * type can't silently disagree.
 */
async function withHint<S extends z.ZodTypeAny>(
  res: Response,
  schema: S,
): Promise<{ data: z.infer<S>; tokenHint: TokenHint | null }> {
  const endpoint = pathnameOf(res.url);
  const raw = res.headers.get("X-Portal-Needs-Token");
  const hintResult = TokenHintSchema.safeParse(raw);
  const tokenHint: TokenHint | null = hintResult.success ? hintResult.data : null;

  if (!res.ok) {
    // Best-effort body parse for the error message. If the body isn't JSON
    // the Error falls back to the HTTP status.
    const body = (await res.json().catch(() => ({ error: `HTTP ${res.status}` }))) as {
      error?: string;
    };
    const detail = body.error ?? `HTTP ${res.status}`;
    const kind: PortalErrorKind = tokenHint ?? "http-error";
    throw new PortalError({ kind, endpoint, detail, status: res.status, tokenHint });
  }

  const parsed = schema.safeParse(await res.json());
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const path = first?.path?.join(".") || "<root>";
    const detail = `${path}: ${first?.message ?? "unknown"}`;
    // Structured log so `grep schema-drift` in browser console surfaces the
    // same record shape the backend emits.
    console.warn({
      event: "schema-drift",
      endpoint,
      direction: "consume",
      issues: parsed.error.issues.slice(0, 3),
    });
    throw new PortalError({ kind: "shape-drift", endpoint, detail, tokenHint });
  }

  return { data: parsed.data, tokenHint };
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

export async function apiSearch(
  params: SearchParams,
): Promise<{ data: HFSearchResult[]; tokenHint: TokenHint | null }> {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.sort) qs.set("sort", params.sort);
  if (params.limit !== undefined) qs.set("limit", String(params.limit));
  if (params.cursor) qs.set("cursor", params.cursor);
  const res = await apiFetch(`/api/models/search?${qs}`);
  return withHint(res, HFSearchResponseSchema);
}

// ---------------------------------------------------------------------------
// Repo
// ---------------------------------------------------------------------------

export async function apiGetRepo(
  repoId: string,
): Promise<{ data: RepoDetail; tokenHint: TokenHint | null }> {
  const [owner, ...rest] = repoId.split("/");
  const repo = rest.join("/");
  const res = await apiFetch(
    `/api/models/repo/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
  );
  return withHint(res, RepoDetailSchema);
}

export async function apiGetRepoTree(
  repoId: string,
  rev?: string,
): Promise<{ data: RepoTreeFile[]; tokenHint: TokenHint | null }> {
  const [owner, ...rest] = repoId.split("/");
  const repo = rest.join("/");
  const qs = rev ? `?rev=${encodeURIComponent(rev)}` : "";
  const res = await apiFetch(
    `/api/models/repo/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tree${qs}`,
  );
  return withHint(res, RepoTreeResponseSchema);
}

export async function apiGetAuthor(
  author: string,
): Promise<{ data: AuthorAvatar; tokenHint: TokenHint | null }> {
  const res = await apiFetch(`/api/models/author/${encodeURIComponent(author)}`);
  return withHint(res, AuthorAvatarSchema);
}

// ---------------------------------------------------------------------------
// Inspect
// ---------------------------------------------------------------------------

export async function apiInspect(
  repoId: string,
  filename: string,
): Promise<{ data: InspectResponse; tokenHint: TokenHint | null }> {
  const qs = new URLSearchParams({ repoId, filename });
  const res = await apiFetch(`/api/models/inspect?${qs}`);
  return withHint(res, InspectResponseSchema);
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

export async function apiStartDownload(
  input: StartDownloadInput,
): Promise<{ data: StartDownloadResponse; tokenHint: TokenHint | null }> {
  const res = await apiFetch("/api/models/download", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return withHint(res, StartDownloadResponseSchema);
}

// "ok" endpoints return a `{ ok: true }` / `{ error }` shape; no declared
// schema, and callers don't read the body (just success/fail). Use a permissive
// passthrough so drift on these endpoints doesn't spuriously fire a banner —
// the auth hint header still gets extracted and the HTTP status still propagates.
const OkResponseSchema = z.unknown();

export async function apiPauseDownload(
  bundleId: string,
): Promise<{ data: unknown; tokenHint: TokenHint | null }> {
  const res = await apiFetch(
    `/api/models/download/${encodeURIComponent(bundleId)}/pause`,
    { method: "POST" },
  );
  return withHint(res, OkResponseSchema);
}

export async function apiResumeDownload(
  bundleId: string,
): Promise<{ data: unknown; tokenHint: TokenHint | null }> {
  const res = await apiFetch(
    `/api/models/download/${encodeURIComponent(bundleId)}/resume`,
    { method: "POST" },
  );
  return withHint(res, OkResponseSchema);
}

export async function apiCancelDownload(
  bundleId: string,
): Promise<{ data: unknown; tokenHint: TokenHint | null }> {
  const res = await apiFetch(`/api/models/download/${encodeURIComponent(bundleId)}`, {
    method: "DELETE",
  });
  return withHint(res, OkResponseSchema);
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
  callbacks: ProgressCallbacks,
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
            // Best-effort parse. SSE frames are not the same reliability
            // surface as JSON response bodies — the schema's enum-of-states
            // catches obvious drift, but we keep the parse permissive so one
            // malformed frame doesn't kill the stream.
            const parsedJson = JSON.parse(raw);
            const parsed = DownloadProgressSchema.safeParse(parsedJson);
            if (!parsed.success) {
              console.warn({
                event: "schema-drift",
                endpoint: "/api/models/download/:id/progress",
                direction: "consume",
                issues: parsed.error.issues.slice(0, 3),
              });
              // Fall through with the raw JSON cast — lets a UI keep updating
              // if a non-critical field drifts — but the warn line flags it.
            }
            const progress = (parsed.success ? parsed.data : parsedJson) as DownloadProgress;
            const evt = currentEvent || progress.status;

            if (evt === "complete" || progress.status === "complete") {
              callbacks.onComplete(progress);
              controller.abort();
              return;
            }
            if (evt === "error" || progress.status === "error") {
              callbacks.onError(progress.error ?? "Download error", progress);
              controller.abort();
              return;
            }
            if (evt === "verifying" || progress.status === "verifying") {
              callbacks.onVerifying(progress);
            } else {
              callbacks.onProgress(progress);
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
  return withHint(res, InstalledModelListSchema);
}

export async function apiDeleteInstalled(
  repoId: string,
  filename: string,
): Promise<{ data: unknown; tokenHint: TokenHint | null }> {
  const [owner, ...rest] = repoId.split("/");
  const repo = rest.join("/");
  const res = await apiFetch(
    `/api/models/installed/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(filename)}`,
    { method: "DELETE" },
  );
  return withHint(res, OkResponseSchema);
}

export async function apiScanDir(): Promise<{
  data: ScanResponse;
  tokenHint: TokenHint | null;
}> {
  const res = await apiFetch("/api/models/scan", { method: "POST" });
  return withHint(res, ScanResponseSchema);
}

// ---------------------------------------------------------------------------
// Updates
// ---------------------------------------------------------------------------

export async function apiGetUpdates(): Promise<{
  data: UpdateStatus[];
  tokenHint: TokenHint | null;
}> {
  const res = await apiFetch("/api/models/updates");
  return withHint(res, UpdateStatusListSchema);
}

export async function apiCheckUpdates(force = false): Promise<{
  data: UpdateStatus[];
  tokenHint: TokenHint | null;
}> {
  const qs = force ? "?force=1" : "";
  const res = await apiFetch(`/api/models/updates/check${qs}`, { method: "POST" });
  return withHint(res, UpdateStatusListSchema);
}

// ---------------------------------------------------------------------------
// HF token management
// ---------------------------------------------------------------------------

export async function apiTokenStatus(): Promise<{
  data: TokenStatus;
  tokenHint: TokenHint | null;
}> {
  const res = await apiFetch("/api/models/hf-token/status");
  return withHint(res, TokenStatusSchema);
}

export async function apiSetToken(token: string): Promise<{
  data: unknown;
  tokenHint: TokenHint | null;
}> {
  const res = await apiFetch("/api/models/hf-token", {
    method: "PUT",
    body: JSON.stringify({ token }),
  });
  return withHint(res, OkResponseSchema);
}

export async function apiDeleteToken(): Promise<{
  data: unknown;
  tokenHint: TokenHint | null;
}> {
  const res = await apiFetch("/api/models/hf-token", { method: "DELETE" });
  return withHint(res, OkResponseSchema);
}
