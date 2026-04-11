/**
 * OpenAPI / Swagger spec auto-discovery.
 *
 * Probes common spec paths against a base URL and returns the first
 * valid OpenAPI or Swagger JSON endpoint found.
 *
 * Extracted from cliToolLayer.ts to separate spec discovery from
 * profile management and CLI binary orchestration.
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Common OpenAPI/Swagger spec paths to probe. */
export const SPEC_PROBE_PATHS = [
  "/openapi.json",
  "/swagger.json",
  "/swagger.v1.json",
  "/api/swagger.json",
  "/api/v1/swagger.json",
  "/api/v2/swagger.json",
  "/v1/openapi.json",
  "/v2/openapi.json",
  "/api-docs",
  "/api/openapi.json",
  "/docs/openapi.json",
  "/.well-known/openapi.json",
];

export const SPEC_PROBE_TIMEOUT_MS = 5000;

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Auto-discover an OpenAPI/Swagger spec URL from a base URL.
 * Probes common paths and returns the first valid one, or null.
 *
 * Note: probeHttp from healthProbe.ts only checks reachability (status codes),
 * but this function additionally validates the response body contains OpenAPI
 * or Swagger markers, so we use raw fetch here for the full validation.
 */
export async function discoverOpenApiSpec(baseUrl: string): Promise<string | null> {
  // Normalize: remove trailing slash
  const base = baseUrl.replace(/\/+$/, "");

  // Probe all paths in parallel with a timeout
  const results = await Promise.allSettled(
    SPEC_PROBE_PATHS.map(async (path) => {
      const url = `${base}${path}`;
      const res = await fetch(url, {
        signal: AbortSignal.timeout(SPEC_PROBE_TIMEOUT_MS),
        headers: { Accept: "application/json" },
      });
      if (!res.ok) return null;
      const text = await res.text();
      // Quick validation: must contain "openapi" or "swagger" key
      if (text.includes('"openapi"') || text.includes('"swagger"')) {
        return url;
      }
      return null;
    }),
  );

  for (const r of results) {
    if (r.status === "fulfilled" && r.value) {
      return r.value;
    }
  }
  return null;
}
