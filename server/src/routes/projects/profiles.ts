import { Hono } from "hono";
import { ConfigProfiles } from "../../config/configProfiles.js";
import { authMiddleware } from "../../auth/middleware.js";

const profilesRoutes = new Hono();

// Scope auth + id-validation to /profiles* only. A bare use("*", ...) leaks onto
// every sibling route registered under the same app.route("/api", ...) prefix
// after profilesRoutes, which previously forced strict route registration order.
profilesRoutes.use("/profiles", authMiddleware());
profilesRoutes.use("/profiles/*", authMiddleware());

const INVALID_ID_RE = /[\/..~]/;

function validateProfileId(id: string): boolean {
  return !INVALID_ID_RE.test(id);
}

function idValidationMiddleware() {
  return async (c: any, next: any) => {
    const path = c.req.path;
    const m = path.match(/\/profiles\/([^/]+)/);
    if (m) {
      const idPart = m[1];
      if (INVALID_ID_RE.test(idPart)) {
        return c.json({ error: "Invalid profile ID" }, 400);
      }
    }
    await next();
  };
}

profilesRoutes.use("/profiles/*", idValidationMiddleware());

profilesRoutes.get("/profiles", (c) => {
  const profiles = ConfigProfiles.listProfiles();
  return c.json(profiles);
});

profilesRoutes.post("/profiles", async (c) => {
  const body = await c.req.json();
  const { id, ...data } = body;
  if (!id || typeof id !== "string") {
    return c.json({ error: "Profile id is required" }, 400);
  }
  try {
    const profile = ConfigProfiles.createProfile(id, data);
    return c.json(profile, 201);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg }, 400);
  }
});

profilesRoutes.get("/profiles/current", (c) => {
  const activeProfileId = ConfigProfiles.getActiveProfileId();
  return c.json({ activeProfileId });
});

profilesRoutes.put("/profiles/current", async (c) => {
  const body = await c.req.json();
  const id = body.id === undefined ? null : body.id;
  if (id !== null && typeof id !== "string") {
    return c.json({ error: "id must be a string or null" }, 400);
  }
  ConfigProfiles.setActiveProfileId(id);
  return c.json({ activeProfileId: id });
});

profilesRoutes.get("/profiles/:id", (c) => {
  const id = c.req.param("id");
  if (!validateProfileId(id)) {
    return c.json({ error: "Invalid profile ID" }, 400);
  }
  const profile = ConfigProfiles.getProfile(id);
  if (!profile) {
    return c.json({ error: "Profile not found" }, 404);
  }
  return c.json(profile);
});

profilesRoutes.put("/profiles/:id", async (c) => {
  const id = c.req.param("id");
  if (!validateProfileId(id)) {
    return c.json({ error: "Invalid profile ID" }, 400);
  }
  const patch = await c.req.json();
  const profile = ConfigProfiles.updateProfile(id, patch);
  if (!profile) {
    return c.json({ error: "Profile not found" }, 404);
  }
  return c.json(profile);
});

profilesRoutes.delete("/profiles/:id", (c) => {
  const id = c.req.param("id");
  if (!validateProfileId(id)) {
    return c.json({ error: "Invalid profile ID" }, 400);
  }
  const deleted = ConfigProfiles.deleteProfile(id);
  if (!deleted) {
    return c.json({ error: "Profile not found" }, 404);
  }
  return c.body(null, 204);
});

profilesRoutes.post("/profiles/:id/restore", (c) => {
  const id = c.req.param("id");
  if (!validateProfileId(id)) {
    return c.json({ error: "Invalid profile ID" }, 400);
  }
  const profile = ConfigProfiles.getProfile(id);
  if (!profile) {
    return c.json({ error: "Profile not found" }, 404);
  }
  const result = ConfigProfiles.applyProfile(id);
  return c.json(result);
});

export { profilesRoutes };
