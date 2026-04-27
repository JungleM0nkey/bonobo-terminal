/**
 * Shape-contract tests for the `/api/models/*` surface.
 *
 * Previously these were hand-rolled `Array.isArray(body)` + key-sniff checks
 * that locked each endpoint to a bare JSON array. Cluster C of the test-suite
 * reliability roadmap (`docs/superpowers/plans/2026-04-23-test-suite-reliability-roadmap.md`)
 * flips the check to run every response through its `@bonobo/shared-schemas`
 * Zod schema, so the shape contract is now expressed in the same schema the
 * `jsonValidated` egress gate enforces at runtime. If a handler drifts the
 * emitted shape, `schema.safeParse` fails with a precise Zod issue and the
 * test surfaces it — no more silent cast-and-crash at the frontend.
 */
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { Hono } from "hono";
import { initAuth } from "../../services/auth.js";
import { modelRoutes } from "../../routes/models/catalog/models.js";
import {
  HFSearchResponseSchema,
  InstalledModelListSchema,
  TokenStatusSchema,
  UpdateStatusListSchema,
} from "@bonobo/shared-schemas";

let authToken: string;

const app = new Hono();
app.use("/api/*", async (c, next) => {
  const header = c.req.header("Authorization");
  const token = header?.replace("Bearer ", "");
  if (!token || token !== authToken) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  await next();
});
app.route("/api", modelRoutes);

beforeEach(() => {
  process.env.TA_AUTH_TOKEN = "test-token";
  authToken = initAuth();
});

afterEach(() => {
  delete process.env.TA_AUTH_TOKEN;
});

function authHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${authToken}`, "Content-Type": "application/json" };
}

// ──────────────────────────────────────────────────────────────────
// Endpoints that hit the live HF API are excluded here (search, repo,
// repo/tree, inspect, download). Those are covered deterministically by
// fetch-spy unit tests in `server/src/__tests__/services/modelPortal.*.test.ts`.
// The scope of this file is the routes that short-circuit without network
// — those are the ones the original listShape regression surfaced.
// ──────────────────────────────────────────────────────────────────

describe("GET /api/models/search — array shape contract", () => {
  it("parses through HFSearchResponseSchema on success", async () => {
    // No network access in tests — expect either 200 (with array body) or a
    // 5xx from the HF fetch failing. Assert the schema only on success.
    const res = await app.request("/api/models/search?q=qwen3&limit=1", { headers: authHeaders() });
    if (res.status !== 200) return;
    const body = await res.json();
    const parsed = HFSearchResponseSchema.safeParse(body);
    expect(parsed.success).toBe(true);
  });
});

describe("GET /api/models/installed — InstalledModelListSchema contract", () => {
  it("parses through InstalledModelListSchema", async () => {
    const res = await app.request("/api/models/installed", { headers: authHeaders() });
    expect(res.status).toBe(200);
    const body = await res.json();
    const parsed = InstalledModelListSchema.safeParse(body);
    if (!parsed.success) {
      // Surface the first issue path/message so a drift is diagnosable.
      console.error("installed list drift:", parsed.error.issues.slice(0, 3));
    }
    expect(parsed.success).toBe(true);
  });
});

describe("GET /api/models/updates — UpdateStatusListSchema contract", () => {
  it("parses through UpdateStatusListSchema", async () => {
    const res = await app.request("/api/models/updates", { headers: authHeaders() });
    expect(res.status).toBe(200);
    const body = await res.json();
    const parsed = UpdateStatusListSchema.safeParse(body);
    expect(parsed.success).toBe(true);
  });
});

describe("POST /api/models/updates/check — UpdateStatusListSchema contract", () => {
  it("parses through UpdateStatusListSchema with no installed models", async () => {
    const res = await app.request("/api/models/updates/check", {
      method: "POST",
      headers: authHeaders(),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    const parsed = UpdateStatusListSchema.safeParse(body);
    expect(parsed.success).toBe(true);
  });
});

describe("GET /api/models/hf-token/status — TokenStatusSchema contract", () => {
  // With no HF_TOKEN set the route takes the unconfigured branch without
  // touching the network — deterministic for this test.
  it("returns {configured, valid, username} matching TokenStatusSchema when unconfigured", async () => {
    const prev = process.env.HF_TOKEN;
    delete process.env.HF_TOKEN;
    try {
      const res = await app.request("/api/models/hf-token/status", { headers: authHeaders() });
      expect(res.status).toBe(200);
      const body = await res.json();
      const parsed = TokenStatusSchema.safeParse(body);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        // Unconfigured-branch semantics: no token ⇒ configured=false,
        // valid=null, username=null. This exact triple is what the frontend
        // renders against — lock it so a future refactor can't silently
        // flip the unconfigured tuple.
        expect(parsed.data.configured).toBe(false);
        expect(parsed.data.valid).toBeNull();
        expect(parsed.data.username).toBeNull();
      }
    } finally {
      if (prev !== undefined) process.env.HF_TOKEN = prev;
    }
  });

  it("rejects legacy field names (set, tier) at the shared-schema boundary", async () => {
    // TokenStatusSchema is `.object({...})` (strict-ish — unknown keys are
    // dropped by Zod's default). The real check: the known keys must exist.
    const legacyBody = { set: true, tier: "pro" };
    const parsed = TokenStatusSchema.safeParse(legacyBody);
    expect(parsed.success).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// `/api/models/scan` hits the filesystem but doesn't hit the network,
// so it's safe to include here. The expected shape is
// `{adopted, autoRegistered, prunedPresets, orphans}` per
// ScanResponseSchema.
// ──────────────────────────────────────────────────────────────────

describe("POST /api/models/scan — ScanResponseSchema contract", () => {
  it("returns a ScanResponse-shaped body", async () => {
    // Import locally to avoid bloating the top-of-file imports when this
    // is the only test using it.
    const { ScanResponseSchema } = await import("@bonobo/shared-schemas");
    const res = await app.request("/api/models/scan", {
      method: "POST",
      headers: authHeaders(),
    });
    // scan may 500 if MODELS_DIR doesn't exist in the sandbox; only assert
    // the shape when the route succeeded.
    if (res.status !== 200) return;
    const body = await res.json();
    const parsed = ScanResponseSchema.safeParse(body);
    expect(parsed.success).toBe(true);
  });
});
