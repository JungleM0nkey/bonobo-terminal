import { Hono } from "hono";
import { screenshotManager } from "../services/screenshotManager.js";
import { getErrorMessage } from "../utils/errorMessage.js";

const screenshotRoutes = new Hono();

// POST /screenshots — save a screenshot (multipart/form-data with PNG blob)
screenshotRoutes.post("/screenshots", async (c) => {
  const contentType = c.req.header("Content-Type") ?? "";

  let buffer: Buffer;
  let filename: string | undefined;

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
  } else {
    // Raw PNG body
    buffer = Buffer.from(await c.req.arrayBuffer());
  }

  if (buffer.length === 0) {
    return c.json({ error: "Empty file" }, 400);
  }

  try {
    const entry = await screenshotManager.save(buffer, filename);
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

// GET /screenshots/:id/thumb — serve the PNG (browser can display inline)
screenshotRoutes.get("/screenshots/:id/thumb", async (c) => {
  const id = decodeURIComponent(c.req.param("id"));
  if (id.includes("..") || id.includes("/") || id.includes("\\")) {
    return c.json({ error: "Invalid screenshot ID" }, 400);
  }
  const data = await screenshotManager.read(id);
  if (!data) return c.json({ error: "Not found" }, 404);

  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=3600",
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
  if (id.includes("..") || id.includes("/") || id.includes("\\")) {
    return c.json({ error: "Invalid screenshot ID" }, 400);
  }
  const deleted = await screenshotManager.delete(id);
  if (!deleted) return c.json({ error: "Not found" }, 404);
  return c.body(null, 204);
});

export { screenshotRoutes };
