import { validatePreviewToken } from "./previewToken.js";
import type { RunnerHandle } from "./runnerRegistry.js";

const SANDBOX_CSP = "sandbox allow-scripts allow-forms";
const STRIPPED_REQUEST_HEADERS = ["host", "authorization", "cookie"];
const STRIPPED_RESPONSE_HEADERS = ["set-cookie", "content-security-policy"];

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

  return new Response(upstream.body, { status: upstream.status, headers: outHeaders });
}
