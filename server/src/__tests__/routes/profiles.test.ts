/**
 * Tests for the Profiles API routes.
 *
 * Uses bun:test with Hono's app.request().
 */
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";

import { initAuth } from "../../services/auth.js";
import { ConfigProfiles } from "../../config/configProfiles.js";
import { SERVER_DATA_DIR } from "../../config/paths.js";
import { Hono } from "hono";
import { profilesRoutes } from "../../routes/projects/profiles.js";

const PROFILES_PATH = join(SERVER_DATA_DIR, "config-profiles.json");

let authToken: string;

const app = new Hono();

app.use("/api/*", async (c, next) => {
  const authHeader = c.req.header("Authorization");
  const token = authHeader?.replace("Bearer ", "");
  if (!token || token !== authToken) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  await next();
});

app.route("/api", profilesRoutes);

function clearProfileDiskData(): void {
  ConfigProfiles.invalidateCache();
  if (existsSync(PROFILES_PATH)) {
    unlinkSync(PROFILES_PATH);
  }
  if (existsSync(`${PROFILES_PATH}.bak`)) {
    unlinkSync(`${PROFILES_PATH}.bak`);
  }
  if (existsSync(`${PROFILES_PATH}.tmp`)) {
    unlinkSync(`${PROFILES_PATH}.tmp`);
  }
}

beforeEach(() => {
  process.env.TA_AUTH_TOKEN = "test-token";
  authToken = initAuth();
  clearProfileDiskData();
});

afterEach(() => {
  delete process.env.TA_AUTH_TOKEN;
  clearProfileDiskData();
});

function authHeaders(): Record<string, string> {
  return {
    Authorization: `Bearer ${authToken}`,
    "Content-Type": "application/json",
  };
}

describe("Profiles routes: Auth enforcement", () => {
  it("rejects GET /api/profiles without token", async () => {
    const res = await app.request("/api/profiles");
    expect(res.status).toBe(401);
  });

  it("rejects POST /api/profiles without token", async () => {
    const res = await app.request("/api/profiles", { method: "POST" });
    expect(res.status).toBe(401);
  });

  it("rejects GET /api/profiles/:id without token", async () => {
    const res = await app.request("/api/profiles/test-profile");
    expect(res.status).toBe(401);
  });

  it("rejects PUT /api/profiles/:id without token", async () => {
    const res = await app.request("/api/profiles/test-profile", { method: "PUT" });
    expect(res.status).toBe(401);
  });

  it("rejects DELETE /api/profiles/:id without token", async () => {
    const res = await app.request("/api/profiles/test-profile", { method: "DELETE" });
    expect(res.status).toBe(401);
  });

  it("rejects GET /api/profiles/current without token", async () => {
    const res = await app.request("/api/profiles/current");
    expect(res.status).toBe(401);
  });

  it("rejects PUT /api/profiles/current without token", async () => {
    const res = await app.request("/api/profiles/current", { method: "PUT" });
    expect(res.status).toBe(401);
  });
});

describe("POST /api/profiles", () => {
  it("creates a profile and returns 201", async () => {
    const res = await app.request("/api/profiles", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ id: "test-profile", name: "Test Profile", description: "A test profile" }),
    });
    expect(res.status).toBe(201);
    const body = await res.json() as Record<string, unknown>;
    expect(body.name).toBe("Test Profile");
    expect(body.description).toBe("A test profile");
    expect(body.createdAt).toBeDefined();
    expect(body.updatedAt).toBeDefined();
  });

  it("returns 400 when id is missing", async () => {
    const res = await app.request("/api/profiles", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ name: "Test Profile" }),
    });
    expect(res.status).toBe(400);
  });

  it("returns 400 for duplicate profile id", async () => {
    await app.request("/api/profiles", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ id: "dup-profile", name: "First" }),
    });
    const res = await app.request("/api/profiles", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ id: "dup-profile", name: "Second" }),
    });
    expect(res.status).toBe(400);
  });
});

describe("GET /api/profiles", () => {
  it("returns array of profile metadata", async () => {
    await app.request("/api/profiles", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ id: "profile-list-test", name: "List Test" }),
    });

    const res = await app.request("/api/profiles", { headers: authHeaders() });
    expect(res.status).toBe(200);
    const body = await res.json() as Array<Record<string, unknown>>;
    expect(Array.isArray(body)).toBe(true);
    const found = body.find((p) => (p as { id: string }).id === "profile-list-test");
    expect(found).toBeDefined();
    expect((found as { name: string }).name).toBe("List Test");
    expect((found as { description?: string }).description).toBeUndefined();
  });

  it("returns empty array when no profiles exist", async () => {
    const res = await app.request("/api/profiles", { headers: authHeaders() });
    expect(res.status).toBe(200);
    const body = await res.json() as unknown[];
    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBe(0);
  });
});

describe("GET /api/profiles/:id", () => {
  it("returns full profile by id", async () => {
    await app.request("/api/profiles", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ id: "get-test", name: "Get Test", description: "For GET testing", frontend: { terminalTheme: "dark" } }),
    });

    const res = await app.request("/api/profiles/get-test", { headers: authHeaders() });
    expect(res.status).toBe(200);
    const body = await res.json() as Record<string, unknown>;
    expect(body.name).toBe("Get Test");
    expect(body.description).toBe("For GET testing");
    expect((body as { frontend?: { terminalTheme?: string } }).frontend?.terminalTheme).toBe("dark");
  });

  it("returns 404 for non-existent profile", async () => {
    const res = await app.request("/api/profiles/non-existent", { headers: authHeaders() });
    expect(res.status).toBe(404);
  });
});

describe("PUT /api/profiles/:id", () => {
  it("updates profile and returns updated profile", async () => {
    await app.request("/api/profiles", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ id: "update-test", name: "Original Name" }),
    });

    const res = await app.request("/api/profiles/update-test", {
      method: "PUT",
      headers: authHeaders(),
      body: JSON.stringify({ name: "Updated Name", description: "New description" }),
    });
    expect(res.status).toBe(200);
    const body = await res.json() as Record<string, unknown>;
    expect(body.name).toBe("Updated Name");
    expect(body.description).toBe("New description");
  });

  it("returns 404 for non-existent profile", async () => {
    const res = await app.request("/api/profiles/does-not-exist", {
      method: "PUT",
      headers: authHeaders(),
      body: JSON.stringify({ name: "New Name" }),
    });
    expect(res.status).toBe(404);
  });
});

describe("DELETE /api/profiles/:id", () => {
  it("deletes profile and returns 204", async () => {
    await app.request("/api/profiles", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ id: "delete-test", name: "To Be Deleted" }),
    });

    const delRes = await app.request("/api/profiles/delete-test", {
      method: "DELETE",
      headers: authHeaders(),
    });
    expect(delRes.status).toBe(204);

    const getRes = await app.request("/api/profiles/delete-test", { headers: authHeaders() });
    expect(getRes.status).toBe(404);
  });

  it("returns 404 for non-existent profile", async () => {
    const res = await app.request("/api/profiles/non-existent", {
      method: "DELETE",
      headers: authHeaders(),
    });
    expect(res.status).toBe(404);
  });
});

describe("GET /api/profiles/current", () => {
  it("returns current active profile id", async () => {
    await app.request("/api/profiles", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ id: "current-test", name: "Current Test" }),
    });
    await app.request("/api/profiles/current", {
      method: "PUT",
      headers: authHeaders(),
      body: JSON.stringify({ id: "current-test" }),
    });

    const res = await app.request("/api/profiles/current", { headers: authHeaders() });
    expect(res.status).toBe(200);
    const body = await res.json() as { activeProfileId: string | null };
    expect(body.activeProfileId).toBe("current-test");
  });

  it("returns null when no profile is active", async () => {
    ConfigProfiles.setActiveProfileId(null);
    const res = await app.request("/api/profiles/current", { headers: authHeaders() });
    expect(res.status).toBe(200);
    const body = await res.json() as { activeProfileId: string | null };
    expect(body.activeProfileId).toBeNull();
  });
});

describe("PUT /api/profiles/current", () => {
  it("sets active profile id", async () => {
    await app.request("/api/profiles", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ id: "set-active-test", name: "Set Active Test" }),
    });

    const res = await app.request("/api/profiles/current", {
      method: "PUT",
      headers: authHeaders(),
      body: JSON.stringify({ id: "set-active-test" }),
    });
    expect(res.status).toBe(200);
    const body = await res.json() as { activeProfileId: string | null };
    expect(body.activeProfileId).toBe("set-active-test");
    expect(ConfigProfiles.getActiveProfileId()).toBe("set-active-test");
  });

  it("can set active profile to null", async () => {
    ConfigProfiles.setActiveProfileId("some-profile");
    const res = await app.request("/api/profiles/current", {
      method: "PUT",
      headers: authHeaders(),
      body: JSON.stringify({ id: null }),
    });
    expect(res.status).toBe(200);
    const body = await res.json() as { activeProfileId: string | null };
    expect(body.activeProfileId).toBeNull();
    expect(ConfigProfiles.getActiveProfileId()).toBeNull();
  });

  it("returns 400 when id is not a string or null", async () => {
    const res = await app.request("/api/profiles/current", {
      method: "PUT",
      headers: authHeaders(),
      body: JSON.stringify({ id: 123 }),
    });
    expect(res.status).toBe(400);
  });
});

describe("Profile ID validation", () => {
  it("returns 400 for profile id containing path traversal sequence", async () => {
    const res = await app.request("/api/profiles/.~", { headers: authHeaders() });
    expect(res.status).toBe(400);
  });

  it("returns 400 for profile id containing tilde", async () => {
    const res = await app.request("/api/profiles/test~profile", { headers: authHeaders() });
    expect(res.status).toBe(400);
  });

  it("returns 400 for profile id containing slash via nested path", async () => {
    const res = await app.request("/api/profiles/foo%2Fbar", { headers: authHeaders() });
    expect(res.status).toBe(400);
  });
});
