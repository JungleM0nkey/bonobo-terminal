import { apiFetch, fetchJson } from "../api";

// ---------------------------------------------------------------------------
// Request helpers — collapse the three repetitive patterns in this module:
//   1. POST/PATCH/PUT that returns JSON   → requestJson
//   2. Mutation with no parsed return     → requestVoid
//   3. GET array that defaults to []      → requestList
// ---------------------------------------------------------------------------

type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

interface RequestOptions {
  method?: Method;
  body?: unknown;
  /** Custom error label for the thrown error message. */
  errorLabel?: string;
}

function buildInit({ method, body }: RequestOptions): RequestInit {
  return {
    ...(method ? { method } : {}),
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  };
}

/** Issue a mutation and return the parsed JSON body. Throws on non-2xx. */
export async function requestJson<T>(url: string, opts: RequestOptions = {}): Promise<T> {
  const res = await apiFetch(url, buildInit(opts));
  if (!res.ok) {
    throw new Error(`${opts.errorLabel ?? "Request"} failed: ${res.status}`);
  }
  return res.json() as Promise<T>;
}

/**
 * Issue a mutation that doesn't need a parsed body. Mirrors the original
 * fire-and-forget DELETE pattern — does NOT throw on non-2xx because the
 * existing call sites never inspected the response. Endpoints that DO need
 * to surface failures should use `requestJson` (or pass a custom errorLabel
 * to a strict variant if/when one is introduced).
 */
export async function requestVoid(url: string, opts: RequestOptions = {}): Promise<void> {
  await apiFetch(url, buildInit(opts));
}

/**
 * Strict variant: throws on non-2xx. Use for write-side endpoints where the
 * caller wants the original `throw new Error(...)` behavior but doesn't need
 * the parsed body.
 */
export async function requestVoidStrict(url: string, opts: RequestOptions = {}): Promise<void> {
  const res = await apiFetch(url, buildInit(opts));
  if (!res.ok) {
    throw new Error(`${opts.errorLabel ?? "Request"} failed: ${res.status}`);
  }
}

/** GET an array, defaulting to `[]` on null/error. */
export async function requestList<T>(url: string): Promise<T[]> {
  return (await fetchJson<T[]>(url)) ?? [];
}

/** GET a nullable single object — passthrough of `fetchJson`. */
export async function requestOptional<T>(url: string): Promise<T | null> {
  return fetchJson<T>(url);
}
