import {
  StartDownloadResponseSchema,
  type StartDownloadResponse,
} from "@bonobo/shared-schemas";
import { getJson, OkResponseSchema, type PortalResult } from "./http.js";

export interface StartDownloadInput {
  repoId: string;
  filename: string;
  commitSha?: string;
  includeMmproj?: boolean;
}

export async function apiStartDownload(
  input: StartDownloadInput,
): Promise<PortalResult<StartDownloadResponse>> {
  return getJson("/api/models/download", StartDownloadResponseSchema, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function apiPauseDownload(bundleId: string): Promise<PortalResult<unknown>> {
  return getJson(
    `/api/models/download/${encodeURIComponent(bundleId)}/pause`,
    OkResponseSchema,
    { method: "POST" },
  );
}

export async function apiResumeDownload(bundleId: string): Promise<PortalResult<unknown>> {
  return getJson(
    `/api/models/download/${encodeURIComponent(bundleId)}/resume`,
    OkResponseSchema,
    { method: "POST" },
  );
}

export async function apiCancelDownload(bundleId: string): Promise<PortalResult<unknown>> {
  return getJson(
    `/api/models/download/${encodeURIComponent(bundleId)}`,
    OkResponseSchema,
    { method: "DELETE" },
  );
}
