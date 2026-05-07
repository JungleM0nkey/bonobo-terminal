import {
  HFSearchResponseSchema,
  type HFSearchResult,
} from "@bonobo/shared-schemas";
import { getJson, type PortalResult } from "./http.js";

export interface SearchParams {
  q?: string;
  sort?: string;
  limit?: number;
  cursor?: string;
}

export async function apiSearch(
  params: SearchParams,
): Promise<PortalResult<HFSearchResult[]>> {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.sort) qs.set("sort", params.sort);
  if (params.limit !== undefined) qs.set("limit", String(params.limit));
  if (params.cursor) qs.set("cursor", params.cursor);
  return getJson(`/api/models/search?${qs}`, HFSearchResponseSchema);
}
