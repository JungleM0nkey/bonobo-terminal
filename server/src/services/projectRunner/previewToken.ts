import { timingSafeEqual } from "crypto";
import type { RunnerHandle } from "./runnerRegistry.js";

export function validatePreviewToken(req: Request, handle: Pick<RunnerHandle, "rid" | "previewToken">): boolean {
  const cookie = parseCookie(req.headers.get("cookie") ?? "")[`bonobo_preview_${handle.rid}`];
  const url = new URL(req.url);
  const query = url.searchParams.get("previewToken");
  const candidate = cookie ?? query ?? "";
  if (candidate.length !== handle.previewToken.length) return false;
  try {
    return timingSafeEqual(Buffer.from(candidate), Buffer.from(handle.previewToken));
  } catch { return false; }
}

function parseCookie(header: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function sealCookieHeader(
  req: Request,
  handle: Pick<RunnerHandle, "rid" | "previewToken">,
  projectId: string,
): string {
  const secure = isSecureRequest(req);
  const secureFlag = secure ? "; Secure" : "";
  return `bonobo_preview_${handle.rid}=${handle.previewToken}; Path=/api/projects/${projectId}/runners/${handle.rid}/preview/; HttpOnly; SameSite=Strict${secureFlag}; Max-Age=3600`;
}

function isSecureRequest(req: Request): boolean {
  const xfp = req.headers.get("x-forwarded-proto");
  if (xfp) {
    // X-Forwarded-Proto can be comma-separated; first value wins.
    const first = xfp.split(",")[0]?.trim().toLowerCase();
    if (first === "https") return true;
    if (first === "http") return false;
  }
  try {
    return new URL(req.url).protocol === "https:";
  } catch {
    return false;
  }
}
