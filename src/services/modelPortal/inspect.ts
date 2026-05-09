import {
  InspectResponseSchema,
  type InspectResponse,
} from "@bonobo/shared-schemas";
import { getJson, type PortalResult } from "./http.js";

export async function apiInspect(
  repoId: string,
  filename: string,
): Promise<PortalResult<InspectResponse>> {
  const qs = new URLSearchParams({ repoId, filename });
  return getJson(`/api/models/inspect?${qs}`, InspectResponseSchema);
}
