/**
 * CLI Tool Layer API routes.
 *
 * Extracted from routes/system.ts to separate CLI tool management
 * endpoints from system health/knowledge endpoints.
 */

import { Hono } from "hono";
import { z } from "zod";
import {
  status as cliToolStatus,
  refreshProfiles as cliToolRefresh,
  listSources,
  addSource,
  removeSource,
  suggestProfilesWithProbes,
  discoverOpenApiSpec,
  listAccessLevels,
  setAccessLevel as setProfileAccessLevel,
} from "../../services/tools/cliToolLayer.js";

export const cliToolRoutes = new Hono();

/** Get CLI tool layer status (ocli + mcp2cli install state, profiles, sources). */
cliToolRoutes.get("/system/cli-tools", (c) => {
  return c.json(cliToolStatus());
});

/** Refresh CLI tool layer profile cache. */
cliToolRoutes.post("/system/cli-tools/refresh", async (c) => {
  await cliToolRefresh();
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// mcp2cli source CRUD
// ---------------------------------------------------------------------------

const mcp2cliSourceSchema = z.object({
  name: z.string().min(1).regex(/^[a-zA-Z0-9_-]+$/, "Name must be alphanumeric, hyphens, or underscores"),
  url: z.string().url(),
  transport: z.enum(["auto", "sse", "streamable"]),
  authHeader: z.string().optional(),
});

/** List all mcp2cli sources. */
cliToolRoutes.get("/system/cli-tools/sources", (c) => {
  return c.json(listSources());
});

/** Add or update an mcp2cli source. */
cliToolRoutes.post("/system/cli-tools/sources", async (c) => {
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: "Invalid JSON body" }, 400); }
  const parsed = mcp2cliSourceSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid source", details: parsed.error.flatten() }, 400);
  }
  addSource({ ...parsed.data, type: "mcp" });
  return c.json(parsed.data, 201);
});

/** Remove an mcp2cli source by name. */
cliToolRoutes.delete("/system/cli-tools/sources/:name", (c) => {
  const name = c.req.param("name");
  const existing = listSources().find((s) => s.name === name);
  if (!existing) {
    return c.json({ error: `Source "${name}" not found` }, 404);
  }
  removeSource(name);
  return c.body(null, 204);
});

// ---------------------------------------------------------------------------
// Profile suggestions & OpenAPI discovery
// ---------------------------------------------------------------------------

/** Suggest ocli profiles based on network topology (services with apiSpecPath). */
cliToolRoutes.get("/system/cli-tools/suggestions", async (c) => {
  const suggestions = await suggestProfilesWithProbes();
  return c.json(suggestions);
});

/** Auto-discover an OpenAPI spec URL from a base URL. */
cliToolRoutes.get("/system/cli-tools/discover-spec", async (c) => {
  const baseUrl = c.req.query("baseUrl");
  if (!baseUrl) {
    return c.json({ error: "Missing baseUrl query parameter" }, 400);
  }
  try {
    new URL(baseUrl);
  } catch {
    return c.json({ error: "Invalid URL" }, 400);
  }
  const specUrl = await discoverOpenApiSpec(baseUrl);
  return c.json({ baseUrl, specUrl });
});

// ---------------------------------------------------------------------------
// Profile access levels
// ---------------------------------------------------------------------------

/** Get all profile access levels. */
cliToolRoutes.get("/system/cli-tools/access-levels", (c) => {
  return c.json(listAccessLevels());
});

const accessLevelSchema = z.object({
  accessLevel: z.enum(["read-only", "read-write"]),
});

/** Set a profile's access level. */
cliToolRoutes.put("/system/cli-tools/access-levels/:name", async (c) => {
  const name = c.req.param("name");
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: "Invalid JSON body" }, 400); }
  const parsed = accessLevelSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid access level", details: parsed.error.flatten() }, 400);
  }
  setProfileAccessLevel(name, parsed.data.accessLevel);
  return c.json({ name, accessLevel: parsed.data.accessLevel });
});
