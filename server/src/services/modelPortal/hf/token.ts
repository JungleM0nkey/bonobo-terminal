/**
 * HF token validation via the whoami-v2 endpoint.
 *
 * Deliberately bypasses `hfFetch` because that wrapper would inject the
 * currently-configured token from env into the Authorization header — and
 * we want to validate the user-supplied candidate token instead.
 */

import { HFWhoamiResponseSchema } from "@bonobo/shared-schemas";
import { HF_API, HFAuthError, parseIngressOrThrow } from "./client.js";

export interface WhoamiResult {
  username: string;
  tier: "free" | "pro" | "enterprise" | "unknown";
}

/** Validate an HF token via whoami-v2. Throws HFAuthError(401) on bad token. */
export async function validateToken(token: string): Promise<WhoamiResult> {
  const res = await fetch(`${HF_API}/api/whoami-v2`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) {
    throw new HFAuthError(401, "needs-token", "Invalid HF token");
  }
  if (!res.ok) throw new Error(`HF whoami failed: ${res.status}`);
  const r = parseIngressOrThrow(
    HFWhoamiResponseSchema,
    await res.json(),
    "/api/models/hf-token/status",
  );
  const plan = String(r.plan ?? "").toLowerCase();
  return {
    username: String(r.name ?? r.fullname ?? "unknown"),
    tier: plan.includes("pro")
      ? "pro"
      : plan.includes("enterprise")
        ? "enterprise"
        : plan === "free"
          ? "free"
          : "unknown",
  };
}
