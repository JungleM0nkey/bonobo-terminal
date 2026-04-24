/**
 * `jsonValidated` — egress gate for routes that emit shared-schema bodies.
 *
 * Every endpoint in scope for Cluster C of the test-suite reliability roadmap
 * (see `docs/superpowers/plans/2026-04-23-test-suite-reliability-roadmap.md`)
 * runs its response body through the matching `@bonobo/shared-schemas` Zod
 * schema before it hits the wire. On success the request returns normally;
 * on failure the helper emits a structured `schema-drift` warning via the
 * shared logger and throws `HttpError(500, ...)` so the route's `respondError`
 * catch block converts it to a 500 response with a developer-facing message
 * — there's no path that silently ships a malformed body.
 *
 * Kept deliberately small and side-effect-light: no decorator, no middleware,
 * no `c.json` subclassing. A route opts in by calling `jsonValidated(c, ...)`
 * at its return point.
 */

import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ZodTypeAny, z } from "zod";
import { HttpError } from "./errors.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("jsonValidated");

export function jsonValidated<S extends ZodTypeAny>(
  c: Context,
  schema: S,
  body: z.infer<S>,
  status: ContentfulStatusCode = 200,
) {
  const result = schema.safeParse(body);
  if (!result.success) {
    const issues = result.error.issues.slice(0, 3);
    log.warn(
      JSON.stringify({
        event: "schema-drift",
        endpoint: c.req.path,
        direction: "egress",
        issues,
      }),
    );
    throw new HttpError(
      500,
      "Internal schema drift — response body doesn't match declared schema",
    );
  }
  return c.json(result.data, status);
}
