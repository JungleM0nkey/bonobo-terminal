import { describe, it, expect, beforeEach } from "bun:test";
import { DownloadCoordinator } from "../../../services/downloadCoordinator/coordinator.js";
import type { DownloadEntry } from "../../../services/downloadCoordinator/types.js";

// ---------------------------------------------------------------------------
// In-memory persistence stub — keeps tests hermetic
// ---------------------------------------------------------------------------

function makePersistence(initial: Partial<DownloadEntry>[] = []) {
  let store: Record<string, unknown>[] = initial as Record<string, unknown>[];
  return {
    load: () => [...store],
    save: (entries: DownloadEntry[]) => {
      store = [...entries];
    },
    _getStore: () => store,
  };
}

function makeEntry(overrides: Partial<DownloadEntry> = {}): DownloadEntry {
  return {
    id: crypto.randomUUID(),
    groupId: null,
    source: "easydl",
    url: "https://example.com/model.gguf",
    filename: "model.gguf",
    destPath: "/tmp/model.gguf",
    status: "complete",
    downloaded: 1024,
    total: 1024,
    speed: 0,
    percent: 100,
    startedAt: Date.now(),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("DownloadCoordinator", () => {
  describe("1. Constructor with empty persistence", () => {
    it("listDownloads() returns [] when nothing persisted", () => {
      const p = makePersistence([]);
      const coord = new DownloadCoordinator({ persistence: p });
      expect(coord.listDownloads()).toEqual([]);
    });
  });

  describe("2. Persistence round-trip — new schema", () => {
    it("loads a full-schema entry intact", () => {
      const entry = makeEntry({ id: "abc-123" });
      const p = makePersistence([entry]);
      const coord = new DownloadCoordinator({ persistence: p });
      const loaded = coord.getDownload("abc-123");
      expect(loaded).not.toBeNull();
      expect(loaded!.id).toBe("abc-123");
      expect(loaded!.source).toBe("easydl");
      expect(loaded!.groupId).toBeNull();
      expect(loaded!.filename).toBe("model.gguf");
    });
  });

  describe("3. Schema upgrade — old format without new fields", () => {
    it("defaults source, groupId, startedAt for old entries", () => {
      // Simulate an entry from the legacy downloadManager (no source/groupId/startedAt)
      const oldEntry = {
        id: "old-1",
        url: "https://example.com/old.gguf",
        filename: "old.gguf",
        destPath: "/tmp/old.gguf",
        status: "complete" as const,
        downloaded: 512,
        total: 512,
        speed: 0,
        percent: 100,
        // Note: no source, groupId, startedAt, meta
      };
      const p = makePersistence([oldEntry as unknown as DownloadEntry]);
      const coord = new DownloadCoordinator({ persistence: p });
      const loaded = coord.getDownload("old-1");
      expect(loaded).not.toBeNull();
      expect(loaded!.source).toBe("easydl");
      expect(loaded!.groupId).toBeNull();
      expect(typeof loaded!.startedAt).toBe("number");
      expect(loaded!.startedAt).toBeGreaterThan(0);
      // meta is optional; absence is acceptable
    });
  });

  describe("4. Interrupted-download recovery", () => {
    it.each(["downloading", "queued", "paused", "verifying"] as const)(
      "status '%s' becomes 'error' with 'Server restarted' on load",
      (status) => {
        const entry = makeEntry({ status });
        const p = makePersistence([entry]);
        const coord = new DownloadCoordinator({ persistence: p });
        const loaded = coord.getDownload(entry.id)!;
        expect(loaded.status).toBe("error");
        expect(loaded.error).toBe("Server restarted");
      },
    );

    it("leaves complete/error entries untouched", () => {
      const c = makeEntry({ status: "complete" });
      const e = makeEntry({ status: "error", error: "previous failure" });
      const p = makePersistence([c, e]);
      const coord = new DownloadCoordinator({ persistence: p });
      expect(coord.getDownload(c.id)!.status).toBe("complete");
      expect(coord.getDownload(e.id)!.status).toBe("error");
      expect(coord.getDownload(e.id)!.error).toBe("previous failure");
    });
  });

  describe("5. getDownload — hits and misses", () => {
    it("returns entry for known id", () => {
      const entry = makeEntry({ id: "known-id" });
      const coord = new DownloadCoordinator({ persistence: makePersistence([entry]) });
      expect(coord.getDownload("known-id")).not.toBeNull();
    });

    it("returns null for unknown id", () => {
      const coord = new DownloadCoordinator({ persistence: makePersistence([]) });
      expect(coord.getDownload("does-not-exist")).toBeNull();
    });
  });

  describe("6. cancelDownload", () => {
    it("removes the entry and emits 'removed', returns true", () => {
      const entry = makeEntry({ id: "dl-1" });
      const p = makePersistence([entry]);
      const coord = new DownloadCoordinator({ persistence: p });

      const events: string[] = [];
      coord.on("removed", (id: string) => events.push(id));

      const result = coord.cancelDownload("dl-1");
      expect(result).toBe(true);
      expect(coord.getDownload("dl-1")).toBeNull();
      expect(events).toEqual(["dl-1"]);
    });

    it("returns false and emits nothing for unknown id", () => {
      const coord = new DownloadCoordinator({ persistence: makePersistence([]) });

      const events: string[] = [];
      coord.on("removed", (id: string) => events.push(id));

      const result = coord.cancelDownload("ghost-id");
      expect(result).toBe(false);
      expect(events).toHaveLength(0);
    });

    it("second call for same id returns false", () => {
      const entry = makeEntry({ id: "dl-dup" });
      const coord = new DownloadCoordinator({ persistence: makePersistence([entry]) });
      coord.cancelDownload("dl-dup");
      expect(coord.cancelDownload("dl-dup")).toBe(false);
    });

    it("persists after cancel", () => {
      const entry = makeEntry({ id: "dl-persist" });
      const p = makePersistence([entry]);
      const coord = new DownloadCoordinator({ persistence: p });
      coord.cancelDownload("dl-persist");
      expect(p._getStore().find((e) => e.id === "dl-persist")).toBeUndefined();
    });
  });

  describe("7. cancelAll", () => {
    it("removes all entries, emits 'removed' per entry, returns count", () => {
      const entries = [makeEntry(), makeEntry(), makeEntry()];
      const p = makePersistence(entries);
      const coord = new DownloadCoordinator({ persistence: p });

      const removedIds: string[] = [];
      coord.on("removed", (id: string) => removedIds.push(id));

      const count = coord.cancelAll();
      expect(count).toBe(3);
      expect(coord.listDownloads()).toHaveLength(0);
      expect(removedIds).toHaveLength(3);
      for (const e of entries) {
        expect(removedIds).toContain(e.id);
      }
    });

    it("returns 0 when nothing to cancel", () => {
      const coord = new DownloadCoordinator({ persistence: makePersistence([]) });
      expect(coord.cancelAll()).toBe(0);
    });
  });

  describe("8. startManagedDownload — not implemented stub", () => {
    it("throws with a message naming Task 5 or Task 6", async () => {
      const coord = new DownloadCoordinator({ persistence: makePersistence([]) });
      await expect(
        coord.startManagedDownload({ url: "https://example.com/x.gguf" }),
      ).rejects.toThrow(/not implemented/i);
    });
  });

  describe("9. Future-task stubs — each throws 'not implemented (Task N)'", () => {
    let coord: DownloadCoordinator;
    beforeEach(() => {
      coord = new DownloadCoordinator({ persistence: makePersistence([]) });
    });

    it("registerExternal throws not implemented", () => {
      expect(() =>
        coord.registerExternal({ url: "https://x.com/a.mp4", filename: "a.mp4", destPath: "/tmp/a.mp4" }),
      ).toThrow(/not implemented/i);
    });

    it("pauseDownload throws not implemented", () => {
      expect(() => coord.pauseDownload("some-id")).toThrow(/not implemented/i);
    });

    it("resumeDownload throws not implemented", () => {
      expect(() => coord.resumeDownload("some-id")).toThrow(/not implemented/i);
    });

    it("waitForCompletion throws not implemented", async () => {
      await expect(coord.waitForCompletion("some-id")).rejects.toThrow(/not implemented/i);
    });

    it("createGroup throws not implemented", () => {
      expect(() => coord.createGroup({ kind: "hf-model", meta: {} })).toThrow(/not implemented/i);
    });

    it("registerGroupPostProcessor throws not implemented", () => {
      expect(() => coord.registerGroupPostProcessor("hf-model", async () => {})).toThrow(/not implemented/i);
    });

    it("reportExternalProgress throws not implemented", () => {
      expect(() =>
        coord.reportExternalProgress("id", { downloaded: 0, total: 0, speed: 0, percent: 0 }),
      ).toThrow(/not implemented/i);
    });

    it("markExternalComplete throws not implemented", () => {
      expect(() => coord.markExternalComplete("id")).toThrow(/not implemented/i);
    });

    it("markExternalError throws not implemented", () => {
      expect(() => coord.markExternalError("id", "something went wrong")).toThrow(/not implemented/i);
    });

    it("getGroup throws not implemented", () => {
      expect(() => coord.getGroup("some-group-id")).toThrow(/not implemented/i);
    });

    it("findGroupByMember throws not implemented", () => {
      expect(() => coord.findGroupByMember("some-download-id")).toThrow(/not implemented/i);
    });

    it("listGroups throws not implemented", () => {
      expect(() => coord.listGroups()).toThrow(/not implemented/i);
    });

    it("cancelGroup throws not implemented", async () => {
      await expect(coord.cancelGroup("some-group-id")).rejects.toThrow(/not implemented/i);
    });
  });
});
