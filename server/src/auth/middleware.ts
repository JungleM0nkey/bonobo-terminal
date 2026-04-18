import { extractBearerToken, validateToken } from "../services/auth.js";
import type { MiddlewareHandler } from "hono";

export function authMiddleware(): MiddlewareHandler {
  return async (c, next) => {
    const token = extractBearerToken(c.req.header("Authorization"));
    if (!validateToken(token)) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    await next();
  };
}
