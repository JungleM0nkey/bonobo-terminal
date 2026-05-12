/**
 * Phase C3 — Download SSE listener consolidation.
 *
 * The legacy /downloads/:id/progress handler registered three EventEmitter
 * listeners (onUpdate, onRemoved, checkDone) with asymmetric cleanup paths,
 * leaking listeners under refresh-mashing. The new handler consolidates all
 * three behind a single `cleanup()` guarded by a `cleaned` flag.
 *
 * This test connects to /progress 100 times against a non-terminal entry
 * (so the handler enters the listener-registration phase), aborts each
 * connection, and asserts the coordinator's listenerCount returns to its
 * baseline for every channel the handler touches.
 */
import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { Hono } from "hono";
import { downloadRoutes } from "../../../../routes/models/catalog/downloads.js";
import { downloadCoordinator } from "../../../../services/downloadCoordinator/index.js";

const app = new Hono().route("/api", downloadRoutes);

// Snapshot baseline listener counts BEFORE the test runs. Other modules may
// have registered persistent subscribers at import time (e.g. the install
// pipeline) and we only care about *our* additions/removals.
let baseUpdate = 0;
let baseRemoved = 0;
let entryId = "";

beforeAll(() => {
  baseUpdate = downloadCoordinator.listenerCount("update");
  baseRemoved = downloadCoordinator.listenerCount("removed");

  // Create a non-terminal external entry so the SSE handler proceeds past
  // its early-return and actually registers the three listeners we care about.
  const entry = downloadCoordinator.registerExternal({
    url: "https://example.com/test.bin",
    filename: "test-listener-count.bin",
    destPath: "/tmp/test-listener-count.bin",
    source: "yt-dlp",
  });
  entryId = entry.id;
});

afterAll(() => {
  // Best-effort: clear the entry so the singleton store isn't littered.
  try { downloadCoordinator.cancelDownload(entryId); } catch { /* ignore */ }
});

describe("GET /api/downloads/:id/progress — listener lifecycle (Phase C3)", () => {
  it("does not leak listeners across 100 connect/disconnect cycles", async () => {
    for (let i = 0; i < 100; i++) {
      const res = await app.request(`/api/downloads/${entryId}/progress`);
      expect(res.status).toBe(200);
      // Read the initial snapshot, give the handler a microtask gap to reach
      // the listener-registration block (Hono dispatches the handler in a
      // detached promise, so listeners are attached just AFTER the snapshot
      // bytes are flushed). Then cancel the body — `responseReadable.cancel`
      // triggers `stream.abort()` which fires `onAbort`, which calls our
      // consolidated cleanup().
      const reader = res.body!.getReader();
      try {
        await reader.read(); // initial snapshot
      } catch { /* ignore */ }
      await new Promise((r) => setTimeout(r, 5));
      try { await reader.cancel(); } catch { /* ignore */ }
      try { reader.releaseLock(); } catch { /* ignore */ }
      // Yield so the onAbort handler runs.
      await new Promise((r) => setTimeout(r, 5));
    }

    // Give any pending micro-tasks a chance to finish before checking counts.
    await new Promise((r) => setTimeout(r, 200));

    expect(downloadCoordinator.listenerCount("update")).toBe(baseUpdate);
    expect(downloadCoordinator.listenerCount("removed")).toBe(baseRemoved);
  });
});
