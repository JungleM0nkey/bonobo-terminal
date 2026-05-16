import { validatePreviewToken } from "./previewToken.js";
import type { RunnerHandle } from "./runnerRegistry.js";

const SANDBOX_CSP = "sandbox allow-scripts allow-forms";
const STRIPPED_REQUEST_HEADERS = ["host", "authorization", "cookie"];
const STRIPPED_RESPONSE_HEADERS = [
  "set-cookie",
  "content-security-policy",
  "strict-transport-security",
  "x-frame-options",
];

export async function proxyPreviewHttp(
  req: Request,
  handle: RunnerHandle,
  projectId: string,
  restPath: string,
): Promise<Response> {
  if (!validatePreviewToken(req, handle)) {
    return new Response(JSON.stringify({ error: "preview token missing or invalid" }),
      { status: 401, headers: { "content-type": "application/json" } });
  }
  if (handle.status !== "running") {
    return new Response(JSON.stringify({ error: "runner not running", status: handle.status }),
      { status: 502, headers: { "content-type": "application/json" } });
  }

  const url = new URL(req.url);
  url.searchParams.delete("previewToken");
  const upstreamUrl = `http://127.0.0.1:${handle.port}${restPath}${url.search}`;

  const upstreamHeaders = new Headers();
  req.headers.forEach((v, k) => {
    if (!STRIPPED_REQUEST_HEADERS.includes(k.toLowerCase())) upstreamHeaders.set(k, v);
  });

  const upstream = await fetch(upstreamUrl, {
    method: req.method,
    headers: upstreamHeaders,
    body: req.method === "GET" || req.method === "HEAD" ? undefined : req.body,
    redirect: "manual",
  });

  const outHeaders = new Headers();
  upstream.headers.forEach((v, k) => {
    if (!STRIPPED_RESPONSE_HEADERS.includes(k.toLowerCase())) outHeaders.set(k, v);
  });
  outHeaders.set("Content-Security-Policy", SANDBOX_CSP);

  // Bug #7: rewrite upstream Location on 3xx so the browser stays inside the proxy
  if (upstream.status >= 300 && upstream.status < 400) {
    const loc = upstream.headers.get("location");
    if (loc) {
      const rewritten = rewriteLocationHeader(loc, handle.port, projectId, handle.rid);
      if (rewritten !== null) outHeaders.set("location", rewritten);
    }
  }

  return new Response(upstream.body, { status: upstream.status, headers: outHeaders });
}

/**
 * If `loc` is an absolute URL pointing at the upstream dev server
 * (http://127.0.0.1:<port> or http://localhost:<port>), rewrite it to the
 * proxy path so the browser keeps navigating through bonobo's CSP.
 * Path-relative redirects (no scheme/host) are returned unchanged — the
 * browser resolves them against the current /preview/* URL, which is correct.
 * Returns `null` when the input should not be rewritten (e.g. external host).
 * Always strips `previewToken` from the query.
 */
function rewriteLocationHeader(loc: string, upstreamPort: number, projectId: string, rid: string): string | null {
  const proxyPrefix = `/api/projects/${projectId}/runners/${rid}/preview`;
  let parsed: URL;
  try {
    // Use a dummy base so relative paths parse; we'll detect absolute via the original string.
    parsed = new URL(loc, "http://placeholder.invalid");
  } catch {
    return null;
  }

  const isAbsolute = /^[a-z][a-z0-9+.-]*:\/\//i.test(loc);
  if (!isAbsolute) {
    // Path-relative. Strip previewToken from the search, return rebuilt path+query+hash.
    parsed.searchParams.delete("previewToken");
    const search = parsed.search;
    const hash = parsed.hash;
    return `${parsed.pathname}${search}${hash}`;
  }

  const upstreamHost = parsed.hostname;
  const upstreamPortStr = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
  const isUpstreamLoopback = (upstreamHost === "127.0.0.1" || upstreamHost === "localhost")
    && upstreamPortStr === String(upstreamPort);
  if (!isUpstreamLoopback) {
    // External absolute redirect — leave as-is (still strip previewToken just in case).
    parsed.searchParams.delete("previewToken");
    return parsed.toString();
  }

  parsed.searchParams.delete("previewToken");
  const pathname = parsed.pathname === "/" ? "/" : parsed.pathname;
  return `${proxyPrefix}${pathname}${parsed.search}${parsed.hash}`;
}

// ---------------------------------------------------------------------------
// WebSocket bridge (used by the outer Hono upgrade handler in routes)
// ---------------------------------------------------------------------------

export interface WsBridge {
  send: (data: string | ArrayBufferView) => void;
  close: (code?: number) => void;
  onUpstreamMessage?: (data: string | Uint8Array) => void;
  onUpstreamClose?: (code: number) => void;
  ready: Promise<void>;
}

/**
 * Opens an inner WebSocket to `innerUrl` and returns a bridge whose
 * `send` writes upstream and whose `onUpstreamMessage`/`onUpstreamClose`
 * fire on inner traffic. The outer Hono mount glues this bridge to the
 * outer WebSocket — see routes integration in Task 15.
 *
 * `ready` resolves when the inner WS reaches the OPEN state, or rejects
 * when the inner socket errors/closes before opening (bug #10). Calls to
 * `send` before `ready` resolves are silently no-op (matches plan:
 * "if OPEN: send").
 */
export function proxyPreviewWs(innerUrl: string, subprotocols?: string[]): WsBridge {
  const inner = new WebSocket(innerUrl, subprotocols);
  let resolveReady!: () => void;
  let rejectReady!: (err: Error) => void;
  let settled = false;
  let opened = false;
  const ready = new Promise<void>((res, rej) => { resolveReady = res; rejectReady = rej; });
  const bridge: WsBridge = {
    send(data) {
      if (inner.readyState === WebSocket.OPEN) inner.send(data as any);
    },
    close(code = 1000) { inner.close(code); },
    ready,
  };
  inner.addEventListener("open", () => {
    opened = true;
    if (!settled) { settled = true; resolveReady(); }
  });
  inner.addEventListener("message", (e) => bridge.onUpstreamMessage?.(e.data as any));
  inner.addEventListener("close", (e) => {
    if (!opened && !settled) {
      settled = true;
      rejectReady(new Error("ws connection failed: closed before open"));
      return;
    }
    bridge.onUpstreamClose?.(e.code);
  });
  inner.addEventListener("error", () => {
    if (!opened && !settled) {
      settled = true;
      rejectReady(new Error("ws connection failed"));
      return;
    }
    bridge.onUpstreamClose?.(1011);
  });
  return bridge;
}
