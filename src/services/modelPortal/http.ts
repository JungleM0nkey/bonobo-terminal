import { z } from "zod";
import { TokenHintSchema, type TokenHint } from "@bonobo/shared-schemas";
import { apiFetch } from "../api.js";
import { PortalError, type PortalErrorKind } from "./errors.js";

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
 * repeated by every endpoint module.
 */
export async function getJson<S extends z.ZodTypeAny>(
  path: string,
  schema: S,
  init?: RequestInit,
): Promise<PortalResult<z.infer<S>>> {
  const res = await apiFetch(path, init);
  return withHint(res, schema);
}
