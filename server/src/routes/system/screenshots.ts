import { Hono } from "hono";
import { screenshotManager } from "../../services/screenshots/index.js";
import { getErrorMessage } from "../../utils/errorMessage.js";

const screenshotRoutes = new Hono();

/** Guard against path traversal and header-injecting filenames. */
function isValidScreenshotId(id: string): boolean {
  // Only allow [A-Za-z0-9._-] — blocks `/`, `\`, `..`, quotes, CR/LF, semicolons.
  return /^[A-Za-z0-9._-]+$/.test(id) && !id.includes("..");
}

// POST /screenshots — save a screenshot (multipart/form-data with PNG blob)
screenshotRoutes.post("/screenshots", async (c) => {
  const contentType = c.req.header("Content-Type") ?? "";

  let buffer: Buffer;
  let filename: string | undefined;
  let convTitle: string | undefined;

  if (contentType.includes("multipart/form-data")) {
    const formData = await c.req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return c.json({ error: "Missing 'file' field" }, 400);
    }
    buffer = Buffer.from(await file.arrayBuffer());
    const nameField = formData.get("filename");
    if (typeof nameField === "string" && nameField) {
      filename = nameField;
    }
    const titleField = formData.get("convTitle");
    if (typeof titleField === "string" && titleField) {
      convTitle = titleField;
    }
  } else {
    // Raw PNG body
    buffer = Buffer.from(await c.req.arrayBuffer());
  }

  if (buffer.length === 0) {
    return c.json({ error: "Empty file" }, 400);
  }

  try {
    const entry = await screenshotManager.save(buffer, filename, convTitle);
    return c.json(entry, 201);
  } catch (err) {
    const message = getErrorMessage(err);
    return c.json({ error: message }, 500);
  }
});

// GET /screenshots — list all screenshots
screenshotRoutes.get("/screenshots", async (c) => {
  const entries = await screenshotManager.list();
  return c.json(entries);
});

// GET /screenshots/:id/thumb — serve the thumbnail PNG (generates if missing)
screenshotRoutes.get("/screenshots/:id/thumb", async (c) => {
  const id = decodeURIComponent(c.req.param("id"));
  if (!isValidScreenshotId(id)) {
    return c.json({ error: "Invalid screenshot ID" }, 400);
  }
  const data = await screenshotManager.readThumb(id);
  if (!data) return c.json({ error: "Not found" }, 404);

  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=3600",
    },
  });
});

// GET /screenshots/:id/download — serve the full PNG for download
screenshotRoutes.get("/screenshots/:id/download", async (c) => {
  const id = decodeURIComponent(c.req.param("id"));
  if (!isValidScreenshotId(id)) {
    return c.json({ error: "Invalid screenshot ID" }, 400);
  }
  const data = await screenshotManager.read(id);
  if (!data) return c.json({ error: "Not found" }, 404);

  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": "image/png",
      "Content-Disposition": `attachment; filename="${id}"`,
      "Cache-Control": "no-store",
    },
  });
});

// DELETE /screenshots — delete all screenshots
screenshotRoutes.delete("/screenshots", async (c) => {
  const count = await screenshotManager.deleteAll();
  return c.json({ deleted: count });
});

// DELETE /screenshots/:id
screenshotRoutes.delete("/screenshots/:id", async (c) => {
  const id = decodeURIComponent(c.req.param("id"));
  if (!isValidScreenshotId(id)) {
    return c.json({ error: "Invalid screenshot ID" }, 400);
  }
  const deleted = await screenshotManager.delete(id);
  if (!deleted) return c.json({ error: "Not found" }, 404);
  return c.body(null, 204);
});

export { screenshotRoutes };
