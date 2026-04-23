/**
 * Regression test for the list-endpoint response-shape bug.
 *
 * The frontend API layer (`src/services/modelPortalApi.ts`) casts the JSON
 * response as a bare array (`InstalledModel[]` / `UpdateStatus[]`). Wrapping
 * the array in an envelope object (`{ installed: [...] }` / `{ updates: [...] }`)
 * compiles fine (TypeScript's `as T` is an unchecked assertion) but produces
 * a runtime crash as soon as any consumer calls `.filter`, `.map`, etc.
 * Symptom: "s.updates.filter is not a function" when opening the Models page.
 *
 * This test locks the three list-returning endpoints to raw-array responses
 * so the shape contract can't drift without a test failure.
 */
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { Hono } from "hono";
import { initAuth } from "../../services/auth.js";
import { modelRoutes } from "../../routes/models.js";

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

describe("GET /api/models/search — array shape contract", () => {
  it("returns a bare JSON array (not an envelope)", async () => {
    // No network access in tests — expect either 200 (with array body) or a
    // 502/5xx from the HF fetch failing. Assert the shape only on success.
    const res = await app.request("/api/models/search?q=qwen3&limit=1", { headers: authHeaders() });
    if (res.status !== 200) return;
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
  });
});

describe("GET /api/models/installed — array shape contract", () => {
  it("returns a bare JSON array (not an envelope)", async () => {
    const res = await app.request("/api/models/installed", { headers: authHeaders() });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
  });
});

describe("GET /api/models/updates — array shape contract", () => {
  it("returns a bare JSON array (not an envelope)", async () => {
    const res = await app.request("/api/models/updates", { headers: authHeaders() });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
  });
});

describe("POST /api/models/updates/check — array shape contract", () => {
  it("returns a bare JSON array (not an envelope)", async () => {
    // With no installed models, checkForUpdates short-circuits and returns [].
    const res = await app.request("/api/models/updates/check", {
      method: "POST",
      headers: authHeaders(),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
  });
});

describe("GET /api/models/hf-token/status — object shape contract", () => {
  // The frontend `TokenStatus` contract is
  //   { configured: boolean, valid: boolean | null, username: string | null }
  // Backend used to return `{ set, username?, tier? }`; consumers read
  // `.configured` / `.valid` and got `undefined` at runtime. Lock the shape
  // here so it can't silently drift back.
  //
  // With no HF_TOKEN set the route takes the unconfigured branch without
  // touching the network — deterministic for this test.
  it("returns {configured, valid, username} with correct types when unconfigured", async () => {
    const prev = process.env.HF_TOKEN;
    delete process.env.HF_TOKEN;
    try {
      const res = await app.request("/api/models/hf-token/status", { headers: authHeaders() });
      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, unknown>;

      expect(Array.isArray(body)).toBe(false);
      expect(typeof body).toBe("object");
      expect(body).not.toBeNull();

      // Required keys present, with the correct primitive shape.
      expect("configured" in body).toBe(true);
      expect("valid" in body).toBe(true);
      expect("username" in body).toBe(true);
      expect(typeof body.configured).toBe("boolean");
      expect(body.valid === null || typeof body.valid === "boolean").toBe(true);
      expect(body.username === null || typeof body.username === "string").toBe(true);

      // Legacy field names must not leak through — drift guards.
      expect("set" in body).toBe(false);
      expect("tier" in body).toBe(false);

      // Unconfigured-branch semantics: no token ⇒ configured=false, valid=null,
      // username=null. This exact triple is what the frontend renders against.
      expect(body.configured).toBe(false);
      expect(body.valid).toBeNull();
      expect(body.username).toBeNull();
    } finally {
      if (prev !== undefined) process.env.HF_TOKEN = prev;
    }
  });
});

// GET /api/models/repo/:owner/:repo/tree — shape contract
//
// SKIPPED at this layer: the route calls `getRepoTree` which hits the real
// Hugging Face API. A pure shape test here would require a network mock or
// a fetch-spy harness, both out of scope for this file. Cluster A of the
// test-suite reliability roadmap adds fetch-spy unit tests for
// `getRepoTree` in `server/src/__tests__/services/` that will cover the
// tree entry shape (rfilename / size / lfs) deterministically without
// network access. See docs/superpowers/plans/2026-04-23-test-suite-reliability-roadmap.md.
