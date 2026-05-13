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

export function sealCookieHeader(handle: Pick<RunnerHandle, "rid" | "previewToken">, projectId: string): string {
  return `bonobo_preview_${handle.rid}=${handle.previewToken}; Path=/api/projects/${projectId}/runners/${handle.rid}/preview/; HttpOnly; SameSite=Strict; Secure; Max-Age=3600`;
}
