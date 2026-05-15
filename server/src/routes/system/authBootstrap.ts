/**
 * GET /api/system/auth-bootstrap-status
 *
 * Public endpoint — intentionally bypasses auth middleware. Lets the frontend
 * AuthStep distinguish "backend not started yet (no token file)" from "token
 * exists but the one you pasted is wrong."
 *
 * Must be mounted BEFORE app.use("/api/*", authMiddleware) in bootstrap/app.ts.
 */
import { Hono } from "hono";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

// Resolves to server/.auth-token regardless of cwd at runtime.
// From server/src/routes/system/ → three levels up → server/
const TOKEN_PATH = resolve(import.meta.dir, "../../../.auth-token");

export const authBootstrapRoutes = new Hono();

authBootstrapRoutes.get("/system/auth-bootstrap-status", (c) => {
  return c.json({ tokenFileExists: existsSync(TOKEN_PATH) });
});
