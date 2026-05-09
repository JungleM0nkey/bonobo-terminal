import type { ZodTypeAny, infer as zInfer } from "zod";
import { emitAuthRequired } from "../utils/events.js";

const TOKEN_KEY = "ta-auth-token";

/** Get the stored auth token. */
export function getAuthToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Set the auth token. */
export function setAuthToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    // localStorage unavailable (private browsing, storage full, etc.)
  }
}

/** Wrapper around fetch() that adds Authorization header. */
export async function apiFetch(
  input: string,
  init?: RequestInit
): Promise<Response> {
  const token = getAuthToken();
  const headers = new Headers(init?.headers);
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  // Auto-set JSON Content-Type for non-GET requests, but skip when body is
  // FormData so the browser can auto-generate the multipart boundary.
  const isFormData = init?.body instanceof FormData;
  if (!headers.has("Content-Type") && init?.method && init.method !== "GET" && !isFormData) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(input, { ...init, headers });

  if (response.status === 401) {
    emitAuthRequired();
  }

  return response;
}

/**
 * Typed JSON fetch — returns parsed T on success, null on HTTP error.
 * Caller handles .catch() and error logging where needed.
 */
export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T | null> {
  const res = await apiFetch(url, init);
  if (!res.ok) return null;
  return res.json() as Promise<T>;
}

/**
 * Schema-validated JSON fetch. Returns the parsed body on success, or null
 * on HTTP error / shape drift. Drift is logged via console.warn with the
 * same `event: "schema-drift"` shape `withHint` uses for portal endpoints,
 * so existing log filters keep working.
 *
 * Use this for non-portal routes whose body shape lives in
 * `@bonobo/shared-schemas`. Portal routes should continue to go through
 * `withHint` in `services/modelPortal/http.ts` because they also extract
 * the `X-Portal-Needs-Token` hint header.
 */
export async function fetchJsonValidated<S extends ZodTypeAny>(
  url: string,
  schema: S,
  init?: RequestInit,
): Promise<zInfer<S> | null> {
  const res = await apiFetch(url, init);
  if (!res.ok) return null;
  const body = await res.json().catch(() => null);
  if (body === null) return null;
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    console.warn({
      event: "schema-drift",
      endpoint: url,
      direction: "consume",
      issues: parsed.error.issues.slice(0, 3),
    });
    return null;
  }
  return parsed.data;
}

/** Build a WebSocket URL (token is sent as first message after connection). */
export function wsUrl(path: string): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}${path}`;
}
