import {
  InstalledModelListSchema,
  ScanResponseSchema,
  type InstalledModel,
  type ScanResponse,
} from "@bonobo/shared-schemas";
import { getJson, OkResponseSchema, splitRepoId, type PortalResult } from "./http.js";

export async function apiListInstalled(): Promise<PortalResult<InstalledModel[]>> {
  return getJson("/api/models/installed", InstalledModelListSchema);
}

export async function apiDeleteInstalled(
  repoId: string,
  filename: string,
): Promise<PortalResult<unknown>> {
  const [owner, repo] = splitRepoId(repoId);
  return getJson(
    `/api/models/installed/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(filename)}`,
    OkResponseSchema,
    { method: "DELETE" },
  );
}

export async function apiScanDir(): Promise<PortalResult<ScanResponse>> {
  return getJson("/api/models/scan", ScanResponseSchema, { method: "POST" });
}
