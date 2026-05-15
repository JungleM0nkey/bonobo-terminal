/**
 * Tests for GET /api/system/auth-bootstrap-status (public endpoint, no auth).
 *
 * Mounts only authBootstrapRoutes on an isolated Hono app — no auth middleware —
 * to verify the shape of the response without needing a full app instance.
 */
import { describe, it, expect } from "bun:test";
import { Hono } from "hono";
import { authBootstrapRoutes } from "../../routes/system/authBootstrap.js";

const app = new Hono().route("/api", authBootstrapRoutes);

describe("GET /api/system/auth-bootstrap-status", () => {
  it("returns 200 without auth header", async () => {
    const res = await app.request("/api/system/auth-bootstrap-status");
    expect(res.status).toBe(200);
    const data = (await res.json()) as { tokenFileExists: boolean };
    expect(typeof data.tokenFileExists).toBe("boolean");
  });

  it("returns tokenFileExists as a boolean regardless of file presence", async () => {
    const res = await app.request("/api/system/auth-bootstrap-status");
    const data = (await res.json()) as { tokenFileExists: boolean };
    // Must be exactly true or false — not null, undefined, or a string
    expect(data.tokenFileExists === true || data.tokenFileExists === false).toBe(true);
  });
});
