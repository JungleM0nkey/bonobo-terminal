import {
  TokenStatusSchema,
  type TokenStatus,
} from "@bonobo/shared-schemas";
import { getJson, OkResponseSchema, type PortalResult } from "./http.js";

export async function apiTokenStatus(): Promise<PortalResult<TokenStatus>> {
  return getJson("/api/models/hf-token/status", TokenStatusSchema);
}

export async function apiSetToken(token: string): Promise<PortalResult<unknown>> {
  return getJson("/api/models/hf-token", OkResponseSchema, {
    method: "PUT",
    body: JSON.stringify({ token }),
  });
}

export async function apiDeleteToken(): Promise<PortalResult<unknown>> {
  return getJson("/api/models/hf-token", OkResponseSchema, { method: "DELETE" });
}
