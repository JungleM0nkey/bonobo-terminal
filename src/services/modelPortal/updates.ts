import {
  UpdateStatusListSchema,
  type UpdateStatus,
} from "@bonobo/shared-schemas";
import { getJson, type PortalResult } from "./http.js";

export async function apiGetUpdates(): Promise<PortalResult<UpdateStatus[]>> {
  return getJson("/api/models/updates", UpdateStatusListSchema);
}

export async function apiCheckUpdates(force = false): Promise<PortalResult<UpdateStatus[]>> {
  const qs = force ? "?force=1" : "";
  return getJson(`/api/models/updates/check${qs}`, UpdateStatusListSchema, {
    method: "POST",
  });
}
