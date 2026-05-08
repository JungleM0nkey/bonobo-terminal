/**
 * Tests for DownloadCoordinator.waitForCompletion (Task 7).
 *
 * Uses the same FakeEasyDL DI pattern as managedDownload.test.ts so we can
 * drive lifecycle events deterministically without real network or timers.
 */

import { describe, it, expect } from "bun:test";
import { EventEmitter } from "events";
import {
  DownloadCoordinator,
  UnknownDownloadError,
} from "../../../services/downloadCoordinator/coordinator.js";
import type { DownloadEntry } from "../../../services/downloadCoordinator/types.js";
import type { EasyDLLike } from "../../../services/downloadCoordinator/index.js";

class FakeEasyDL extends EventEmitter implements EasyDLLike {
  public started = false;
  public destroyed = false;
  start(): void { this.started = true; }
  destroy(): void { this.destroyed = true; }
}

function makePersistence() {
  let store: Record<string, unknown>[] = [];
  return {
    load: () => [...store],
    save: (entries: DownloadEntry[]) => {
      store = entries as unknown as Record<string, unknown>[];
    },
  };
}

function makeCoordinator(fake: FakeEasyDL): DownloadCoordinator {
  return new DownloadCoordinator({
    persistence: makePersistence(),
    downloadDir: "/tmp/test-downloads",
    easydlFactory: () => fake,
  });
}

describe("DownloadCoordinator.waitForCompletion", () => {
  it("resolves with the entry when the download completes", async () => {
    const fake = new FakeEasyDL();
    const coord = makeCoordinator(fake);
    const baseline = coord.listenerCount("update");

    const entry = await coord.startManagedDownload({
      url: "https://example.com/file.bin",
    });

    const wait = coord.waitForCompletion(entry.id);

    fake.emit("metadata", { size: 100, savedFilePath: entry.destPath });
    fake.emit("end");

    const result = await wait;
    expect(result.status).toBe("complete");
    expect(result.id).toBe(entry.id);
    // Listener cleanup
    expect(coord.listenerCount("update")).toBe(baseline);
    expect(coord.listenerCount("removed")).toBe(0);
  });

  it("rejects with cause when the download errors", async () => {
    const fake = new FakeEasyDL();
    const coord = makeCoordinator(fake);
    const baseline = coord.listenerCount("update");

    const entry = await coord.startManagedDownload({
      url: "https://example.com/file.bin",
    });

    const wait = coord.waitForCompletion(entry.id);

    fake.emit("error", new Error("network gone"));

    await expect(wait).rejects.toMatchObject({
      message: expect.stringContaining("network gone") as unknown as string,
    });

    // re-trigger to inspect cause
    try {
      await coord.waitForCompletion(entry.id);
    } catch (err) {
      const e = err as Error & { cause?: Error };
      expect(e.cause).toBeInstanceOf(Error);
      expect((e.cause as Error).message).toBe("network gone");
    }

    expect(coord.listenerCount("update")).toBe(baseline);
    expect(coord.listenerCount("removed")).toBe(0);
  });

  it("rejects when the download is cancelled (entry removed)", async () => {
    const fake = new FakeEasyDL();
    const coord = makeCoordinator(fake);
    const baseline = coord.listenerCount("update");

    const entry = await coord.startManagedDownload({
      url: "https://example.com/file.bin",
    });

    const wait = coord.waitForCompletion(entry.id);
    coord.cancelDownload(entry.id);

    await expect(wait).rejects.toMatchObject({
      message: expect.stringContaining("cancelled") as unknown as string,
    });

    expect(coord.listenerCount("update")).toBe(baseline);
    expect(coord.listenerCount("removed")).toBe(0);
  });

  it("rejects with AbortError and cancels the download when the signal aborts", async () => {
    const fake = new FakeEasyDL();
    const coord = makeCoordinator(fake);

    const entry = await coord.startManagedDownload({
      url: "https://example.com/file.bin",
    });

    const ac = new AbortController();
    const wait = coord.waitForCompletion(entry.id, { signal: ac.signal });

    ac.abort();

    let caught: Error | undefined;
    try {
      await wait;
    } catch (err) {
      caught = err as Error;
    }
    expect(caught).toBeDefined();
    expect(caught!.name).toBe("AbortError");
    // Entry should have been cancelled (and thus removed)
    expect(coord.getDownload(entry.id)).toBeNull();
  });

  it("rejects synchronously with UnknownDownloadError when the id is not tracked", async () => {
    const fake = new FakeEasyDL();
    const coord = makeCoordinator(fake);

    let caught: unknown;
    try {
      await coord.waitForCompletion("does-not-exist");
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(UnknownDownloadError);
    expect((caught as UnknownDownloadError).id).toBe("does-not-exist");
  });

  it("resolves immediately when the entry is already complete", async () => {
    const fake = new FakeEasyDL();
    const coord = makeCoordinator(fake);

    // registerCompleted creates a terminal entry directly
    const entry = coord.registerCompleted({
      url: "https://example.com/file.bin",
      filename: "file.bin",
      destPath: "/tmp/test-downloads/file.bin",
      totalBytes: 1234,
    });

    const baseline = coord.listenerCount("update");
    const result = await coord.waitForCompletion(entry.id);
    expect(result.status).toBe("complete");
    expect(result.id).toBe(entry.id);
    // No listeners registered for the synchronous path
    expect(coord.listenerCount("update")).toBe(baseline);
  });

  it("rejects immediately when the entry is already in error state", async () => {
    const fake = new FakeEasyDL();
    const coord = makeCoordinator(fake);

    const entry = await coord.startManagedDownload({
      url: "https://example.com/file.bin",
    });
    fake.emit("error", new Error("boom"));

    const baseline = coord.listenerCount("update");
    let caught: Error | undefined;
    try {
      await coord.waitForCompletion(entry.id);
    } catch (err) {
      caught = err as Error;
    }
    expect(caught).toBeDefined();
    expect(caught!.message).toContain("boom");
    expect(coord.listenerCount("update")).toBe(baseline);
  });

  it("does not leak listeners across many sequential waits", async () => {
    let currentFake: FakeEasyDL = new FakeEasyDL();
    const coord = new DownloadCoordinator({
      persistence: makePersistence(),
      downloadDir: "/tmp/test-downloads",
      easydlFactory: () => currentFake,
    });
    const baseline = coord.listenerCount("update");

    for (let i = 0; i < 5; i++) {
      currentFake = new FakeEasyDL();
      const entry = await coord.startManagedDownload({
        url: `https://example.com/file-${i}.bin`,
      });
      const wait = coord.waitForCompletion(entry.id);
      currentFake.emit("metadata", { size: 100, savedFilePath: entry.destPath });
      currentFake.emit("end");
      await wait;
    }

    expect(coord.listenerCount("update")).toBe(baseline);
    expect(coord.listenerCount("removed")).toBe(0);
  });
});
