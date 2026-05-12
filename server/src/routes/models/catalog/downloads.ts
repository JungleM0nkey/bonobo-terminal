import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { resolve } from "path";
import { readFileSync, existsSync } from "fs";
import { unlink } from "fs/promises";
import { downloadCoordinator, type DownloadEntry } from "../../../services/downloadCoordinator/index.js";
import type { DownloadGroup } from "../../../services/downloadCoordinator/types.js";
import { getErrorMessage } from "../../../utils/errorMessage.js";
import { DUMPS_DIR, DOWNLOADS_DIR } from "../../../config/paths.js";

const downloadRoutes = new Hono();

const startSchema = z.object({
  url: z.string().url(),
  filename: z.string().optional(),
});

// POST /downloads — start a new download
downloadRoutes.post("/downloads", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const parsed = startSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid request", details: parsed.error.flatten() }, 400);
  }

  try {
    const entry = await downloadCoordinator.startDownload(parsed.data.url, parsed.data.filename);
    return c.json({ id: entry.id, filename: entry.filename, totalBytes: entry.total }, 201);
  } catch (err: unknown) {
    const message = getErrorMessage(err);
    return c.json({ error: message }, 500);
  }
});

// GET /downloads — list all downloads
downloadRoutes.get("/downloads", (c) => {
  return c.json(downloadCoordinator.listDownloads());
});

// GET /downloads/:id/progress — SSE stream for real-time progress
downloadRoutes.get("/downloads/:id/progress", (c) => {
  const id = c.req.param("id");
  const entry = downloadCoordinator.getDownload(id);

  if (!entry) {
    return c.json({ error: "Download not found" }, 404);
  }

  return streamSSE(c, async (stream) => {
    // Send current state immediately
    await stream.writeSSE({ data: JSON.stringify(toProgressEvent(entry)) });

    // If already done, close stream
    if (entry.status === "complete" || entry.status === "error") {
      return;
    }

    // Phase C3: register all three listeners together and tear them down
    // through a single cleanup() guarded by a `cleaned` flag. Previously
    // `checkDone` was removed in 2 paths while `onUpdate`/`onRemoved` were
    // removed in 1 — re-entrant removals under refresh-mashing left
    // listeners attached to the coordinator's EventEmitter.
    await new Promise<void>((resolve) => {
      let cleaned = false;

      const onUpdate = async (_updatedId: string, updated: DownloadEntry) => {
        if (_updatedId !== id) return;
        try {
          await stream.writeSSE({ data: JSON.stringify(toProgressEvent(updated)) });
        } catch {
          // Client disconnected mid-write
          cleanup();
        }
      };

      const onRemoved = (removedId: string) => {
        if (removedId !== id) return;
        cleanup();
      };

      const checkDone = (_updatedId: string, updated: DownloadEntry) => {
        if (_updatedId !== id) return;
        if (updated.status === "complete" || updated.status === "error") {
          cleanup();
        }
      };

      function cleanup() {
        if (cleaned) return;
        cleaned = true;
        downloadCoordinator.removeListener("update", onUpdate);
        downloadCoordinator.removeListener("removed", onRemoved);
        downloadCoordinator.removeListener("update", checkDone);
        resolve();
      }

      downloadCoordinator.on("update", onUpdate);
      downloadCoordinator.on("removed", onRemoved);
      downloadCoordinator.on("update", checkDone);

      // Client disconnect path
      stream.onAbort(() => cleanup());
    });
  });
});

// GET /downloads/stream — global SSE feed of every coordinator event.
// One subscription per client; the frontend Downloads tab uses this instead
// of opening a per-entry SSE per visible row. Initial snapshot contains all
// current entries + groups so the client can render without backfill calls.
downloadRoutes.get("/downloads/stream", (c) => {
  return streamSSE(c, async (stream) => {
    // Initial snapshot
    await stream.writeSSE({
      event: "snapshot",
      data: JSON.stringify({
        entries: downloadCoordinator.listDownloads(),
        groups: downloadCoordinator.listGroups(),
      }),
    });

    let aborted = false;
    const safeWrite = async (event: string, payload: unknown): Promise<void> => {
      if (aborted) return;
      try {
        await stream.writeSSE({ event, data: JSON.stringify(payload) });
      } catch {
        aborted = true;
      }
    };

    const onEntryUpdate = (id: string, entry: DownloadEntry): void => {
      void safeWrite("entry.update", { id, entry });
    };
    const onEntryRemoved = (id: string): void => {
      void safeWrite("entry.removed", { id });
    };
    const onGroupUpdate = (id: string, group: DownloadGroup): void => {
      void safeWrite("group.update", { id, group });
    };
    const onGroupComplete = (id: string, group: DownloadGroup): void => {
      void safeWrite("group.complete", { id, group });
    };
    const onGroupError = (id: string, group: DownloadGroup): void => {
      void safeWrite("group.error", { id, group });
    };

    downloadCoordinator.on("update", onEntryUpdate);
    downloadCoordinator.on("removed", onEntryRemoved);
    downloadCoordinator.on("group:update", onGroupUpdate);
    downloadCoordinator.on("group:complete", onGroupComplete);
    downloadCoordinator.on("group:error", onGroupError);

    const cleanup = (): void => {
      aborted = true;
      downloadCoordinator.off("update", onEntryUpdate);
      downloadCoordinator.off("removed", onEntryRemoved);
      downloadCoordinator.off("group:update", onGroupUpdate);
      downloadCoordinator.off("group:complete", onGroupComplete);
      downloadCoordinator.off("group:error", onGroupError);
    };

    await new Promise<void>((resolve) => {
      stream.onAbort(() => {
        cleanup();
        resolve();
      });
    });
  });
});

// POST /downloads/:id/pause
downloadRoutes.post("/downloads/:id/pause", (c) => {
  const id = c.req.param("id");
  const entry = downloadCoordinator.pauseDownload(id);
  if (!entry) return c.json({ error: "Download not found" }, 404);
  return c.json(entry);
});

// POST /downloads/:id/resume
downloadRoutes.post("/downloads/:id/resume", (c) => {
  const id = c.req.param("id");
  const entry = downloadCoordinator.resumeDownload(id);
  if (!entry) return c.json({ error: "Download not found" }, 404);
  return c.json(entry);
});

// DELETE /downloads — clear all downloads
downloadRoutes.delete("/downloads", (c) => {
  const count = downloadCoordinator.cancelAll();
  return c.json({ deleted: count });
});

// DELETE /downloads/:id[?file=true]
// Without the query, behaves like before: dismisses the entry from the
// coordinator (and cleans chunks for in-progress managed downloads, but
// leaves completed files on disk).
// With ?file=true, additionally unlinks the on-disk file. Only allowed for
// `complete` entries whose destPath lives under DOWNLOADS_DIR or DUMPS_DIR
// (same boundary as /content).
downloadRoutes.delete("/downloads/:id", async (c) => {
  const id = c.req.param("id");
  const deleteFile = c.req.query("file") === "true";

  if (deleteFile) {
    const entry = downloadCoordinator.getDownload(id);
    if (!entry) return c.json({ error: "Download not found" }, 404);
    if (entry.status !== "complete" || !entry.destPath) {
      return c.json({ error: "Only completed downloads can be deleted from disk" }, 400);
    }
    const realPath = resolve(entry.destPath);
    const allowedDirs = [resolve(DUMPS_DIR), resolve(DOWNLOADS_DIR)];
    const isAllowedDir = allowedDirs.some((dir) => realPath.startsWith(dir + "/"));
    if (!isAllowedDir) {
      return c.json({ error: "File deletion is not allowed for this path" }, 403);
    }
    try {
      await unlink(realPath);
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== "ENOENT") {
        return c.json({ error: getErrorMessage(err) }, 500);
      }
      // ENOENT: file already gone — proceed to remove coordinator entry.
    }
  }

  const removed = downloadCoordinator.cancelDownload(id);
  if (!removed) return c.json({ error: "Download not found" }, 404);
  return c.body(null, 204);
});

// GET /downloads/:id/content — read a completed file's content (dumps or regular downloads)
// Only supports text-based files (json, txt, html, css, js, etc.)
downloadRoutes.get("/downloads/:id/content", (c) => {
  const id = c.req.param("id");
  const entry = downloadCoordinator.getDownload(id);
  if (!entry) return c.json({ error: "Download not found" }, 404);
  if (entry.status !== "complete" || !entry.destPath) {
    return c.json({ error: "Download not complete" }, 400);
  }

  const realPath = resolve(entry.destPath);
  const allowedDirs = [resolve(DUMPS_DIR), resolve(DOWNLOADS_DIR)];
  const isAllowedDir = allowedDirs.some((dir) => realPath.startsWith(dir + "/"));
  if (!isAllowedDir) {
    return c.json({ error: "Content viewing is not allowed for this file" }, 403);
  }
  if (!existsSync(realPath)) {
    return c.json({ error: "File not found on disk" }, 404);
  }

  const filename = entry.filename.toLowerCase();
  const isJsonLike = filename.endsWith(".json") || filename.endsWith(".jsonl");

  try {
    const raw = readFileSync(realPath, "utf-8");
    if (isJsonLike) {
      const data = JSON.parse(raw);
      return c.json(data);
    }
    return c.text(raw);
  } catch {
    return c.json({ error: "Failed to read file content" }, 500);
  }
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function toProgressEvent(entry: DownloadEntry) {
  if (entry.status === "complete") {
    return { type: "complete", id: entry.id, path: entry.destPath };
  }
  if (entry.status === "error") {
    return { type: "error", id: entry.id, error: entry.error };
  }
  return {
    type: "progress",
    id: entry.id,
    downloaded: entry.downloaded,
    total: entry.total,
    speed: entry.speed,
    percent: entry.percent,
    status: entry.status,
  };
}

export { downloadRoutes };
