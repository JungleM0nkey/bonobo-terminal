import { Hono } from "hono";
import { existsSync, statSync } from "fs";
import { resolve, basename } from "path";
import { DOWNLOADS_DIR } from "../../config/paths.js";

const mediaRoutes = new Hono();

const MIME_TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".gif": "image/gif",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

// GET /media/:filename — serve a file from ~/Downloads
mediaRoutes.get("/media/:filename", async (c) => {
  const filename = decodeURIComponent(c.req.param("filename"));

  // Prevent path traversal
  const safe = basename(filename);
  if (safe !== filename || filename.includes("..")) {
    return c.json({ error: "Invalid filename" }, 400);
  }

  const filePath = resolve(DOWNLOADS_DIR, safe);
  if (!existsSync(filePath)) {
    return c.json({ error: "Not found" }, 404);
  }

  const stat = statSync(filePath);
  const ext = safe.slice(safe.lastIndexOf(".")).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? "application/octet-stream";

  // Support Range requests for video seeking
  const range = c.req.header("Range");
  if (range) {
    const match = range.match(/bytes=(\d+)-(\d*)/);
    if (match) {
      const start = parseInt(match[1], 10);
      const end = match[2] ? parseInt(match[2], 10) : stat.size - 1;
      const chunkSize = end - start + 1;

      const file = Bun.file(filePath);
      const slice = file.slice(start, end + 1);

      return new Response(slice, {
        status: 206,
        headers: {
          "Content-Type": contentType,
          "Content-Range": `bytes ${start}-${end}/${stat.size}`,
          "Content-Length": String(chunkSize),
          "Accept-Ranges": "bytes",
        },
      });
    }
  }

  const file = Bun.file(filePath);
  return new Response(file, {
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(stat.size),
      "Accept-Ranges": "bytes",
      "Cache-Control": "public, max-age=3600",
    },
  });
});

export { mediaRoutes };
