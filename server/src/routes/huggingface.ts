/**
 * Deprecated — superseded by /api/models/*. Kept for one release cycle
 * so any straggler frontend paths continue to work via 308 redirects.
 *
 * Old mount: app.route("/api/huggingface", hfRoutes)
 * Old paths:   GET /api/huggingface/search
 *              GET /api/huggingface/models/:id
 *
 * New paths:   GET /api/models/search
 *              GET /api/models/repo/:owner/:repo
 */
import { Hono } from "hono";

const hfRoutes = new Hono();

hfRoutes.all("/search", (c) => {
  const qs = c.req.url.includes("?") ? "?" + c.req.url.split("?")[1] : "";
  return c.redirect(`/api/models/search${qs}`, 308);
});

hfRoutes.all("/models/*", (c) => {
  // Strip everything up to and including /models/ then rewrite to /repo/
  const tail = c.req.path.replace(/^.*\/models\//, "");
  return c.redirect(`/api/models/repo/${tail}`, 308);
});

export { hfRoutes };
