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
