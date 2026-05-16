import { z } from "zod";
import { TokenHintSchema, type TokenHint } from "@bonobo/shared-schemas";
import { apiFetch } from "../api.js";
import { PortalError, type PortalErrorKind } from "./errors.js";

/**
 * Wall-clock ceiling for one portal JSON call. Without this, a dead or
 * unreachable backend leaves `apiFetch`'s promise pending forever — the UI
 * (Browse skeleton, Installed list, etc.) stays in `loading: true` with no
 * way to recover. 15s tolerates a cold HF search but surfaces a clear error
 * banner when the backend genuinely isn't responding.
 *
 * Streaming endpoints (SSE, status streams) do NOT go through `getJson`,
 * so this ceiling never applies to them.
 */
const PORTAL_TIMEOUT_MS = 15_000;

// ---------------------------------------------------------------------------
// Shared types + helpers for every modelPortal endpoint.
// ---------------------------------------------------------------------------

/** Standard `{ data, tokenHint }` envelope returned by every portal call. */
export type PortalResult<T> = { data: T; tokenHint: TokenHint | null };

/**
 * "ok" endpoints return `{ ok: true }` / `{ error }` — callers don't read the
 * body. Permissive passthrough so drift on these doesn't fire a banner; the
 * auth hint header still gets extracted and HTTP status still propagates.
 */
export const OkResponseSchema = z.unknown();

function pathnameOf(url: string): string {
  try {
    return new URL(url, window.location.origin).pathname;
  } catch {
    return url;
  }
}

/** `"owner/some/repo"` → `["owner", "some/repo"]`. */
export function splitRepoId(repoId: string): [string, string] {
  const [owner, ...rest] = repoId.split("/");
  return [owner, rest.join("/")];
}

/**
 * Wraps a Response, extracts the optional token hint header, and validates
 * the JSON body against the passed schema. On shape drift throws
 * `PortalError{kind:"shape-drift"}`; on HTTP failure throws
 * `PortalError{kind:"needs-token"|"gated"|"ratelimit"|"http-error"}`.
 */
export async function withHint<S extends z.ZodTypeAny>(
  res: Response,
  schema: S,
): Promise<PortalResult<z.infer<S>>> {
  const endpoint = pathnameOf(res.url);
  const raw = res.headers.get("X-Portal-Needs-Token");
  const hintResult = TokenHintSchema.safeParse(raw);
  const tokenHint: TokenHint | null = hintResult.success ? hintResult.data : null;

  if (!res.ok) {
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

/**
 * Fetch + validate in one call. Removes the `apiFetch` → `withHint` pair
 * repeated by every endpoint module. Enforces a 15s wall-clock ceiling
 * (see `PORTAL_TIMEOUT_MS`) — a dead backend converts to a clean
 * `PortalError{kind:"network"}` banner instead of a stuck spinner.
 */
export async function getJson<S extends z.ZodTypeAny>(
  path: string,
  schema: S,
  init?: RequestInit,
): Promise<PortalResult<z.infer<S>>> {
  const timeout = AbortSignal.timeout(PORTAL_TIMEOUT_MS);
  const signal = init?.signal
    ? AbortSignal.any([init.signal, timeout])
    : timeout;

  let res: Response;
  try {
    res = await apiFetch(path, { ...init, signal });
  } catch (err) {
    // `AbortSignal.timeout()` throws `DOMException{name:"TimeoutError"}` in
    // both browser and bun runtimes; caller-initiated aborts use
    // `name:"AbortError"`. Check `timeout.aborted` to disambiguate when the
    // name is ambiguous (some browser versions used AbortError for both).
    if (timeout.aborted) {
      throw new PortalError({
        kind: "network",
        endpoint: pathnameOf(path),
        detail: `No response from backend within ${PORTAL_TIMEOUT_MS / 1000}s. Is the server running?`,
      });
    }
    if (
      err instanceof DOMException
      && (err.name === "AbortError" || err.name === "TimeoutError")
    ) {
      // Caller-initiated abort — propagate untouched so they can detect it.
      throw err;
    }
    // Raw transport failure (DNS, TCP reset, CORS). Wrap so the store's
    // shared `searchError` banner has a typed message instead of `[object
    // Object]`.
    throw new PortalError({
      kind: "network",
      endpoint: pathnameOf(path),
      detail: err instanceof Error ? err.message : "Network error",
    });
  }
  return withHint(res, schema);
}
