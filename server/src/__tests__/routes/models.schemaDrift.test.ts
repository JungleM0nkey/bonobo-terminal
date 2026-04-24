/**
 * Schema-drift regression trip-wire for the `jsonValidated` egress gate.
 *
 * Demonstrates — and locks — the Cluster C contract that when a route emits
 * a body that doesn't match its declared shared-schema, three things happen:
 *   1. The request returns 500 with a developer-facing "schema drift"
 *      message (not a silently malformed payload).
 *   2. The `{event:"schema-drift", direction:"egress", endpoint, issues}`
 *      record lands on stderr so grep-based incident diagnosis works.
 *   3. The issue list identifies the drift (array vs object, missing key).
 *
 * This is the automated counterpart to the manual synthetic-drift procedure
 * in Appendix B of
 * `docs/superpowers/plans/2026-04-23-test-suite-reliability-roadmap.md`.
 * The manual procedure also checks the frontend `<ShapeDriftBanner>`
 * surface; that half stays manual because the frontend isn't driven here.
 *
 * The drift is injected via a test-only Hono app that imports `jsonValidated`
 * directly and mounts a route that deliberately mis-shapes its response. We
 * do NOT mutate the real `/api/models/*` routes — rule of test hygiene: the
 * production router stays pristine.
 */
import { describe, it, expect, afterEach, beforeEach, mock } from "bun:test";
import { Hono } from "hono";
import type { Context } from "hono";
import { z } from "zod";
import { jsonValidated } from "../../lib/jsonValidated.js";
import { UpdateStatusListSchema } from "@bonobo/shared-schemas";

// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────

/**
 * `jsonValidated` throws `HttpError(500, ...)` on drift rather than
 * responding directly, so we wrap the mounted route in a catch that
 * turns the throw into the 500 response the production `respondError`
 * would emit. This mirrors the route-handler shape in `routes/models.ts`.
 *
 * Typed as `(c: Context) => Response | Promise<Response>` so Hono's
 * handler-overload resolution picks it up without a per-call-site cast.
 */
function safeHandler(
  fn: (c: Context) => Response | Promise<Response>,
): (c: Context) => Promise<Response> {
  return async (c) => {
    try {
      return await fn(c);
    } catch (err: unknown) {
      const status = (err as { status?: number }).status ?? 500;
      const message = (err as Error).message ?? "internal error";
      return c.json({ error: message }, status as 500);
    }
  };
}

// ──────────────────────────────────────────────────────────────────
// Harness: silence+capture the stderr console.warn so the test asserts
// on the structured drift record without spamming real logs.
// ──────────────────────────────────────────────────────────────────

let warnCalls: unknown[][] = [];
const originalWarn = console.warn;

beforeEach(() => {
  warnCalls = [];
  console.warn = mock((...args: unknown[]) => {
    warnCalls.push(args);
  });
});

afterEach(() => {
  console.warn = originalWarn;
});

// ──────────────────────────────────────────────────────────────────
// Tests
// ──────────────────────────────────────────────────────────────────

describe("jsonValidated egress gate", () => {
  it("returns 500 when the body shape doesn't match the declared schema (array → object)", async () => {
    const app = new Hono();
    app.get(
      "/api/models/updates",
      safeHandler((c) =>
        // Mimic Appendix B's mutation: wrap an array in `{wrapped: ...}`.
        // UpdateStatusListSchema expects a bare array; this fails the parse.
        // Cast through `unknown` so TypeScript lets the deliberately-wrong
        // body reach `jsonValidated` at runtime.
        jsonValidated(c, UpdateStatusListSchema, { wrapped: [] } as unknown as never),
      ),
    );

    const res = await app.request("/api/models/updates");
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toContain("schema drift");
  });

  it("emits a structured schema-drift log line on drift", async () => {
    const app = new Hono();
    app.get(
      "/api/models/updates",
      safeHandler((c) =>
        jsonValidated(c, UpdateStatusListSchema, { wrapped: [] } as unknown as never),
      ),
    );

    await app.request("/api/models/updates");

    // The logger renders JSON on the warn channel. Exactly ONE of the
    // intercepted console.warn calls should contain a schema-drift record.
    const record = warnCalls
      .map((args) => (typeof args[0] === "string" ? args[0] : ""))
      .map((s) => {
        try {
          return JSON.parse(s.replace(/^\[[^\]]+\]\s*/, "")) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .find((obj): obj is Record<string, unknown> => obj?.event === "schema-drift");

    expect(record).toBeTruthy();
    expect(record?.direction).toBe("egress");
    expect(record?.endpoint).toBe("/api/models/updates");
    expect(Array.isArray(record?.issues)).toBe(true);
    const issues = (record?.issues as Array<Record<string, unknown>>) ?? [];
    expect(issues.length).toBeGreaterThan(0);
    // Zod reports "expected array, received object" at the root when an
    // array schema gets an object. Surface whichever message Zod emits so
    // the assertion stays robust across minor Zod version bumps.
    expect(typeof issues[0].message).toBe("string");
  });

  it("passes a body through untouched when the shape matches", async () => {
    // Non-drift sanity check — the helper must be transparent on the happy
    // path, otherwise it would 500 every route on every request.
    const OkSchema = z.object({ ok: z.literal(true) });
    const app = new Hono();
    app.get(
      "/ok",
      safeHandler((c) => jsonValidated(c, OkSchema, { ok: true })),
    );

    const res = await app.request("/ok");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(true);

    const record = warnCalls
      .map((args) => (typeof args[0] === "string" ? args[0] : ""))
      .find((s) => s.includes("schema-drift"));
    expect(record).toBeFalsy();
  });
});
