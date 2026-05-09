/**
 * Tests for DownloadCoordinator's Task 5 methods:
 * startManagedDownload, pauseDownload, resumeDownload, cancelDownload (with transport).
 *
 * Uses a factory DI seam to inject FakeEasyDL instead of real EasyDL.
 */

import { describe, it, expect } from "bun:test";
import { EventEmitter } from "events";
import { DownloadCoordinator } from "../../../services/downloadCoordinator/coordinator.js";
import type { DownloadEntry } from "../../../services/downloadCoordinator/types.js";
import type { EasyDLLike } from "../../../services/downloadCoordinator/index.js";

// ---------------------------------------------------------------------------
// Fake EasyDL
// ---------------------------------------------------------------------------

class FakeEasyDL extends EventEmitter implements EasyDLLike {
  public started = false;
  public destroyed = false;

  start(): void {
    this.started = true;
  }

  destroy(): void {
    this.destroyed = true;
  }
}

// ---------------------------------------------------------------------------
// Persistence stub
// ---------------------------------------------------------------------------

function makePersistence(initial: Partial<DownloadEntry>[] = []) {
  let store: Record<string, unknown>[] = initial as Record<string, unknown>[];
  return {
    load: () => [...store],
    save: (entries: DownloadEntry[]) => {
      store = entries as unknown as Record<string, unknown>[];
    },
    _getStore: () => store,
  };
}

// ---------------------------------------------------------------------------
// Coordinator factory with injected EasyDL factory
// ---------------------------------------------------------------------------

function makeCoordinator(fakeFactory?: () => FakeEasyDL) {
  const p = makePersistence([]);
  let lastFake: FakeEasyDL | null = null;

  const coord = new DownloadCoordinator({
    persistence: p,
    downloadDir: "/tmp/test-downloads",
    easydlFactory: fakeFactory
      ? (_url: string, _dest: string, _opts: unknown) => {
          const fake = fakeFactory();
          lastFake = fake;
          return fake;
        }
      : undefined,
  });

  return {
    coord,
    p,
    getLastFake: () => lastFake,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("DownloadCoordinator — managed downloads (Task 5)", () => {
  describe("1. startManagedDownload returns queued entry", () => {
    it("returns an entry with status:queued, source:easydl, groupId:null, startedAt>0", async () => {
      const fake = new FakeEasyDL();
      const { coord } = makeCoordinator(() => fake);

      const entry = await coord.startManagedDownload({
        url: "https://example.com/model.gguf",
        filename: "model.gguf",
      });

      expect(entry.status).toBe("queued");
      expect(entry.source).toBe("easydl");
      expect(entry.groupId).toBeNull();
      expect(entry.startedAt).toBeGreaterThan(0);
      expect(entry.url).toBe("https://example.com/model.gguf");
      expect(entry.filename).toBe("model.gguf");
    });

    it("is found in listDownloads immediately", async () => {
      const fake = new FakeEasyDL();
      const { coord } = makeCoordinator(() => fake);

      const entry = await coord.startManagedDownload({
        url: "https://example.com/model.gguf",
      });

      expect(coord.getDownload(entry.id)).not.toBeNull();
      expect(coord.listDownloads()).toHaveLength(1);
    });

    it("uses groupId from opts when provided", async () => {
      const fake = new FakeEasyDL();
      const { coord } = makeCoordinator(() => fake);

      // Create the group first — Task 8 added validation that rejects
      // unknown groupIds (was a no-op stub when this test was originally written).
      const group = coord.createGroup({ kind: "ad-hoc" });

      const entry = await coord.startManagedDownload({
        url: "https://example.com/model.gguf",
        groupId: group.id,
      });

      expect(entry.groupId).toBe(group.id);
    });

    it("persists the entry to the persistence adapter", async () => {
      const fake = new FakeEasyDL();
      const { coord, p } = makeCoordinator(() => fake);

      await coord.startManagedDownload({
        url: "https://example.com/model.gguf",
      });

      expect(p._getStore()).toHaveLength(1);
    });
  });

  describe("2. metadata event → downloading", () => {
    it("updates entry to downloading with total set, emits update", async () => {
      const fake = new FakeEasyDL();
      const { coord } = makeCoordinator(() => fake);

      const updates: Array<{ id: string; entry: DownloadEntry }> = [];
      coord.on("update", (id: string, entry: DownloadEntry) => updates.push({ id, entry }));

      const entry = await coord.startManagedDownload({
        url: "https://example.com/model.gguf",
      });

      fake.emit("metadata", { size: 5_000_000, savedFilePath: "/tmp/test-downloads/model.gguf" });

      const updated = coord.getDownload(entry.id)!;
      expect(updated.total).toBe(5_000_000);
      expect(updated.status).toBe("downloading");
      expect(updates.some(u => u.id === entry.id)).toBe(true);
    });

    it("updates destPath from metadata.savedFilePath", async () => {
      const fake = new FakeEasyDL();
      const { coord } = makeCoordinator(() => fake);

      const entry = await coord.startManagedDownload({
        url: "https://example.com/model.gguf",
        filename: "model.gguf",
      });

      fake.emit("metadata", { size: 1000, savedFilePath: "/tmp/test-downloads/model(1).gguf" });

      expect(coord.getDownload(entry.id)!.destPath).toBe("/tmp/test-downloads/model(1).gguf");
    });
  });

  describe("3. progress event → throttled update emissions", () => {
    it("emits update on first progress event", async () => {
      const fake = new FakeEasyDL();
      const { coord } = makeCoordinator(() => fake);

      const updates: Array<DownloadEntry> = [];
      coord.on("update", (_id: string, e: DownloadEntry) => updates.push(e));

      await coord.startManagedDownload({ url: "https://example.com/f.bin" });
      fake.emit("metadata", { size: 1_000_000, savedFilePath: "/tmp/f.bin" });

      // Clear metadata update
      const preCount = updates.length;

      fake.emit("progress", { total: { bytes: 100_000, speed: 50_000, percentage: 10 } });

      expect(updates.length).toBe(preCount + 1);
    });

    it("throttles rapid subsequent progress events (only first fires within window)", async () => {
      const fake = new FakeEasyDL();
      const { coord } = makeCoordinator(() => fake);

      const updates: Array<DownloadEntry> = [];
      coord.on("update", (_id: string, e: DownloadEntry) => updates.push(e));

      await coord.startManagedDownload({ url: "https://example.com/f.bin" });
      fake.emit("metadata", { size: 1_000_000, savedFilePath: "/tmp/f.bin" });

      const countAfterMetadata = updates.length;

      // Fire 5 progress events in rapid succession (same ms clock)
      for (let i = 1; i <= 5; i++) {
        fake.emit("progress", { total: { bytes: i * 100_000, speed: 50_000, percentage: i * 10 } });
      }

      // Only one of the 5 progress events should have fired (throttle window = 500ms by default)
      // The first fires, subsequent 4 are suppressed
      const newUpdates = updates.length - countAfterMetadata;
      expect(newUpdates).toBe(1);
    });

    it("updates entry fields even when progress is throttled (in-memory state is current)", async () => {
      const fake = new FakeEasyDL();
      const { coord } = makeCoordinator(() => fake);

      const entry = await coord.startManagedDownload({ url: "https://example.com/f.bin" });
      fake.emit("metadata", { size: 1_000_000, savedFilePath: "/tmp/f.bin" });

      fake.emit("progress", { total: { bytes: 100_000, speed: 50_000, percentage: 10 } });
      fake.emit("progress", { total: { bytes: 200_000, speed: 50_000, percentage: 20 } });

      // In-memory entry should reflect latest
      const current = coord.getDownload(entry.id)!;
      expect(current.downloaded).toBe(200_000);
      expect(current.percent).toBe(20);
    });
  });

  describe("4. end event → complete", () => {
    it("transitions to complete with percent=100, speed=0, downloaded=total", async () => {
      const fake = new FakeEasyDL();
      const { coord } = makeCoordinator(() => fake);

      const entry = await coord.startManagedDownload({ url: "https://example.com/f.bin" });
      fake.emit("metadata", { size: 1_000_000, savedFilePath: "/tmp/f.bin" });
      fake.emit("end");

      const final = coord.getDownload(entry.id)!;
      expect(final.status).toBe("complete");
      expect(final.percent).toBe(100);
      expect(final.speed).toBe(0);
      expect(final.downloaded).toBe(final.total);
    });

    it("persists on completion", async () => {
      const fake = new FakeEasyDL();
      const { coord, p } = makeCoordinator(() => fake);

      const entry = await coord.startManagedDownload({ url: "https://example.com/f.bin" });
      fake.emit("metadata", { size: 1_000_000, savedFilePath: "/tmp/f.bin" });
      fake.emit("end");

      const stored = p._getStore().find((e) => e.id === entry.id) as DownloadEntry | undefined;
      expect(stored?.status).toBe("complete");
    });
  });

  describe("5. error event", () => {
    it("transitions to error with the message", async () => {
      const fake = new FakeEasyDL();
      const { coord } = makeCoordinator(() => fake);

      const entry = await coord.startManagedDownload({ url: "https://example.com/f.bin" });
      fake.emit("error", new Error("connection refused"));

      const failed = coord.getDownload(entry.id)!;
      expect(failed.status).toBe("error");
      expect(failed.error).toBe("connection refused");
      expect(failed.speed).toBe(0);
    });

    it("persists error state", async () => {
      const fake = new FakeEasyDL();
      const { coord, p } = makeCoordinator(() => fake);

      const entry = await coord.startManagedDownload({ url: "https://example.com/f.bin" });
      fake.emit("error", new Error("timeout"));

      const stored = p._getStore().find((e) => e.id === entry.id) as DownloadEntry | undefined;
      expect(stored?.status).toBe("error");
      expect(stored?.speed).toBe(0);
    });
  });

  describe("6. pauseDownload", () => {
    it("pauses a downloading entry: handle cancelled, status=paused, speed=0, emits update", async () => {
      const fake = new FakeEasyDL();
      const { coord } = makeCoordinator(() => fake);

      const updateIds: string[] = [];
      coord.on("update", (id: string) => updateIds.push(id));

      const entry = await coord.startManagedDownload({ url: "https://example.com/f.bin" });
      fake.emit("metadata", { size: 1_000_000, savedFilePath: "/tmp/f.bin" });

      const result = coord.pauseDownload(entry.id);

      expect(result?.status).toBe("paused");
      expect(result?.speed).toBe(0);
      expect(fake.destroyed).toBe(true);
      expect(updateIds).toContain(entry.id);
    });

    it("is a no-op (returns entry unchanged) when status is not downloading", async () => {
      const fake = new FakeEasyDL();
      const { coord } = makeCoordinator(() => fake);

      // Entry is queued, not downloading yet
      const entry = await coord.startManagedDownload({ url: "https://example.com/f.bin" });

      const result = coord.pauseDownload(entry.id);
      // Should return the entry but not change status (it's queued, not downloading)
      expect(result?.status).toBe("queued");
    });

    it("returns null for unknown id", () => {
      const { coord } = makeCoordinator();
      expect(coord.pauseDownload("nonexistent-id")).toBeNull();
    });
  });

  describe("7. resumeDownload", () => {
    it("resumes a paused entry: status=queued, persists, emits update, transport restarted", async () => {
      const fakes: FakeEasyDL[] = [];
      const { coord } = makeCoordinator(() => {
        const f = new FakeEasyDL();
        fakes.push(f);
        return f;
      });

      const entry = await coord.startManagedDownload({ url: "https://example.com/f.bin" });
      fakes[0].emit("metadata", { size: 1_000_000, savedFilePath: "/tmp/f.bin" });

      // Pause
      coord.pauseDownload(entry.id);
      expect(coord.getDownload(entry.id)!.status).toBe("paused");

      // Resume
      const resumed = coord.resumeDownload(entry.id);

      // A second fake should have been created for the resume
      expect(fakes.length).toBe(2);
      expect(fakes[1].started).toBe(true);
      expect(resumed?.status).toBe("queued");
    });

    it("returns entry unchanged when status is not paused", async () => {
      const fake = new FakeEasyDL();
      const { coord } = makeCoordinator(() => fake);

      const entry = await coord.startManagedDownload({ url: "https://example.com/f.bin" });
      // Status is queued, not paused
      const result = coord.resumeDownload(entry.id);
      expect(result?.status).toBe("queued"); // unchanged
    });

    it("returns null for unknown id", () => {
      const { coord } = makeCoordinator();
      expect(coord.resumeDownload("nonexistent")).toBeNull();
    });
  });

  describe("8. cancelDownload with active handle", () => {
    it("cancels handle, emits removed", async () => {
      const fake = new FakeEasyDL();
      const { coord } = makeCoordinator(() => fake);

      const removedIds: string[] = [];
      coord.on("removed", (id: string) => removedIds.push(id));

      const entry = await coord.startManagedDownload({ url: "https://example.com/f.bin" });
      fake.emit("metadata", { size: 1_000_000, savedFilePath: "/tmp/f.bin" });

      const result = coord.cancelDownload(entry.id);

      expect(result).toBe(true);
      expect(fake.destroyed).toBe(true);
      expect(removedIds).toContain(entry.id);
      expect(coord.getDownload(entry.id)).toBeNull();
    });
  });

  describe("9. cancelAll with multiple active handles", () => {
    it("tears down all handles, emits removed for each", async () => {
      const fakes: FakeEasyDL[] = [];
      const { coord } = makeCoordinator(() => {
        const f = new FakeEasyDL();
        fakes.push(f);
        return f;
      });

      const removedIds: string[] = [];
      coord.on("removed", (id: string) => removedIds.push(id));

      const e1 = await coord.startManagedDownload({ url: "https://example.com/a.bin" });
      const e2 = await coord.startManagedDownload({ url: "https://example.com/b.bin" });
      const e3 = await coord.startManagedDownload({ url: "https://example.com/c.bin" });

      const count = coord.cancelAll();

      expect(count).toBe(3);
      expect(fakes.every(f => f.destroyed)).toBe(true);
      expect(removedIds).toContain(e1.id);
      expect(removedIds).toContain(e2.id);
      expect(removedIds).toContain(e3.id);
    });
  });

  describe("10. destroy() cancels all handles", () => {
    it("calls cancel on all active transport handles before clearing", async () => {
      const fakes: FakeEasyDL[] = [];
      const { coord } = makeCoordinator(() => {
        const f = new FakeEasyDL();
        fakes.push(f);
        return f;
      });

      await coord.startManagedDownload({ url: "https://example.com/a.bin" });
      await coord.startManagedDownload({ url: "https://example.com/b.bin" });

      coord.destroy();

      expect(fakes.every(f => f.destroyed)).toBe(true);
    });
  });

  describe("11. Concurrency cap", () => {
    it("throws when starting a 6th managed download", async () => {
      const { coord } = makeCoordinator(() => new FakeEasyDL());

      // Start 5 downloads
      for (let i = 0; i < 5; i++) {
        await coord.startManagedDownload({ url: `https://example.com/file${i}.bin` });
      }

      // 6th should throw
      await expect(
        coord.startManagedDownload({ url: "https://example.com/file6.bin" }),
      ).rejects.toThrow(/concurrency limit/i);
    });
  });

  describe("12. Size limit via metadata", () => {
    it("sets status=error with formatted message, tears down handle", async () => {
      const fake = new FakeEasyDL();
      const { coord } = makeCoordinator(() => fake);

      // We need to set a known limit — use env override or rely on default (2GB)
      // Emit a size larger than the limit
      const entry = await coord.startManagedDownload({ url: "https://example.com/huge.bin" });

      // Default limit is loaded from limits.json. We'll set a tiny fake limit
      // by emitting a size much larger than normal.
      // We can't easily override the limit here without DI, so we test the outcome
      // by emitting a size larger than LIMITS.maxDownloadSizeBytes (2GB default)
      const oversizeBytes = 3 * 1024 * 1024 * 1024; // 3 GB
      fake.emit("metadata", { size: oversizeBytes, savedFilePath: "/tmp/huge.bin" });

      const failed = coord.getDownload(entry.id)!;
      expect(failed.status).toBe("error");
      expect(failed.error).toMatch(/GB.*limit/i);
      expect(failed.speed).toBe(0);
      expect(fake.destroyed).toBe(true);
    });
  });

  describe("12b. maxBytes override (HF model install path)", () => {
    it("Number.POSITIVE_INFINITY bypasses the cap so multi-GB GGUFs proceed", async () => {
      const fake = new FakeEasyDL();
      const { coord } = makeCoordinator(() => fake);

      const entry = await coord.startManagedDownload({
        url: "https://example.com/big.gguf",
        maxBytes: Number.POSITIVE_INFINITY,
      });

      // Emit metadata bigger than the default 2 GB cap — without the
      // override this would trip the size-limit guard.
      const oversizeBytes = 3 * 1024 * 1024 * 1024; // 3 GB
      fake.emit("metadata", { size: oversizeBytes, savedFilePath: "/tmp/big.gguf" });

      const live = coord.getDownload(entry.id)!;
      expect(live.status).toBe("downloading");
      expect(live.total).toBe(oversizeBytes);
      expect(fake.destroyed).toBe(false);
    });
  });

  describe("13. extraHeaders forwarded to factory", () => {
    it("passes extraHeaders as httpOptions.headers in factory opts", async () => {
      let capturedOpts: unknown;
      const fake = new FakeEasyDL();

      const p = makePersistence([]);
      const coord = new DownloadCoordinator({
        persistence: p,
        downloadDir: "/tmp/test-downloads",
        easydlFactory: (_url: string, _dest: string, opts: unknown) => {
          capturedOpts = opts;
          return fake;
        },
      });

      await coord.startManagedDownload({
        url: "https://example.com/model.gguf",
        extraHeaders: { Authorization: "Bearer hf-secret" },
      });

      expect((capturedOpts as { httpOptions?: { headers?: Record<string, string> } }).httpOptions?.headers).toEqual({
        Authorization: "Bearer hf-secret",
      });
    });
  });

  describe("14. URL validation", () => {
    it("throws before any persistence for localhost URL", async () => {
      const { coord, p } = makeCoordinator(() => new FakeEasyDL());

      await expect(
        coord.startManagedDownload({ url: "http://localhost/x" }),
      ).rejects.toThrow(/localhost|loopback|not allowed/i);

      expect(p._getStore()).toHaveLength(0);
    });

    it("throws for private IP addresses", async () => {
      const { coord } = makeCoordinator(() => new FakeEasyDL());

      await expect(
        coord.startManagedDownload({ url: "http://192.168.1.1/file.bin" }),
      ).rejects.toThrow(/private|not allowed/i);
    });

    it("throws for non-http scheme", async () => {
      const { coord } = makeCoordinator(() => new FakeEasyDL());

      await expect(
        coord.startManagedDownload({ url: "ftp://example.com/file.bin" }),
      ).rejects.toThrow(/scheme|blocked/i);
    });
  });
});
