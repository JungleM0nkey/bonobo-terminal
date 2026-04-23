/**
 * Deprecated — auto-created presets are managed via /api/models/installed.
 * Kept as a 308 shim for one release cycle; to be deleted in Deploy #2.
 *
 * Old mount: app.route("/api", hfPresetRoutes)
 * Old paths:   GET /api/hf-presets
 *              POST /api/hf-presets
 *              DELETE /api/hf-presets/:id
 */
import { Hono } from "hono";

const hfPresetRoutes = new Hono();

hfPresetRoutes.get("/hf-presets", (c) => c.redirect("/api/models/installed", 308));

hfPresetRoutes.post("/hf-presets", (c) =>
  c.json(
    { error: "HFPreset create is now automatic on install. See /api/models/download." },
    410,
  ),
);

hfPresetRoutes.delete("/hf-presets/:id", (c) =>
  c.json(
    { error: "Delete via /api/models/installed/:owner/:repo/:filename" },
    410,
  ),
);

export { hfPresetRoutes };
