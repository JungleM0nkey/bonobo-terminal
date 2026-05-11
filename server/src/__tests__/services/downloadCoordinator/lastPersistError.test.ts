/**
 * Tests for the sticky `lastPersistError` snapshot surfaced through the
 * coordinator's `getLastPersistError()` method (and re-published via
 * `GET /api/system/services.downloads.lastPersistError`).
 *
 * Persist failures are silently swallowed by design — the crash-safe wrapper
 * keeps the in-memory store mutating so a chatty progress stream that
 * coincides with disk-full / permission-denied doesn't tear the store down.
 * `getLastPersistError()` is the observable channel that surfaces the
 * underlying problem without operators having to grep logs.
 */

import { describe, it, expect } from "bun:test";
import { DownloadCoordinator } from "../../../services/downloadCoordinator/coordinator.js";
import type { DownloadEntry } from "../../../services/downloadCoordinator/types.js";

/**
 * Persistence stub whose `save` throws on demand. Toggle `shouldFail` to
 * simulate the disk-full / permission-denied scenarios the lifecycle's
 * crash-safe wrapper is designed to absorb.
 */
function makeFailingPersistence(): {
  load: () => Record<string, unknown>[];
  save: (entries: DownloadEntry[]) => void;
  shouldFail: { value: boolean; message: string };
} {
  let store: Record<string, unknown>[] = [];
  const flag = { value: false, message: "ENOSPC: no space left on device" };
  return {
    load: () => [...store],
    save: (entries) => {
      if (flag.value) {
        throw new Error(flag.message);
      }
      store = entries as unknown as Record<string, unknown>[];
    },
    shouldFail: flag,
  };
}

function makeCoordinator(persistence: ReturnType<typeof makeFailingPersistence>) {
  return new DownloadCoordinator({
    persistence,
    downloadDir: "/tmp/test-downloads",
    skipOrphanCleanup: true,
  });
}

describe("DownloadCoordinator — lastPersistError sticky snapshot", () => {
  it("is null before any persist failure", () => {
    const persistence = makeFailingPersistence();
    const coord = makeCoordinator(persistence);
    expect(coord.getLastPersistError()).toBeNull();
  });

  it("captures the message and a recent timestamp on the first persist failure", () => {
    const persistence = makeFailingPersistence();
    const coord = makeCoordinator(persistence);

    persistence.shouldFail.value = true;
    const before = Date.now();
    // registerCompleted triggers store.insert → persist → adapter throws.
    coord.registerCompleted({
      url: "https://example.com/a.bin",
      filename: "a.bin",
      destPath: "/tmp/test-downloads/a.bin",
      totalBytes: 100,
    });
    const after = Date.now();

    const snapshot = coord.getLastPersistError();
    expect(snapshot).not.toBeNull();
    expect(snapshot!.message).toBe("ENOSPC: no space left on device");
    expect(snapshot!.count).toBe(1);
    expect(snapshot!.at).toBeGreaterThanOrEqual(before);
    expect(snapshot!.at).toBeLessThanOrEqual(after);
  });

  it("increments count on each subsequent failure", () => {
    const persistence = makeFailingPersistence();
    const coord = makeCoordinator(persistence);
    persistence.shouldFail.value = true;

    // Each registerCompleted triggers one persist call.
    coord.registerCompleted({
      url: "https://example.com/a.bin",
      filename: "a.bin",
      destPath: "/tmp/test-downloads/a.bin",
      totalBytes: 100,
    });
    coord.registerCompleted({
      url: "https://example.com/b.bin",
      filename: "b.bin",
      destPath: "/tmp/test-downloads/b.bin",
      totalBytes: 200,
    });
    coord.registerCompleted({
      url: "https://example.com/c.bin",
      filename: "c.bin",
      destPath: "/tmp/test-downloads/c.bin",
      totalBytes: 300,
    });

    expect(coord.getLastPersistError()?.count).toBe(3);
  });

  it("is sticky — successful persists after a failure leave the snapshot in place", () => {
    const persistence = makeFailingPersistence();
    const coord = makeCoordinator(persistence);

    // First, a failure.
    persistence.shouldFail.value = true;
    coord.registerCompleted({
      url: "https://example.com/a.bin",
      filename: "a.bin",
      destPath: "/tmp/test-downloads/a.bin",
      totalBytes: 100,
    });
    const snapshotAfterFailure = coord.getLastPersistError();
    expect(snapshotAfterFailure).not.toBeNull();

    // Then disk recovers — successful persists.
    persistence.shouldFail.value = false;
    coord.registerCompleted({
      url: "https://example.com/b.bin",
      filename: "b.bin",
      destPath: "/tmp/test-downloads/b.bin",
      totalBytes: 200,
    });

    // Snapshot is unchanged. Operators use `at` (compared to wall-clock) to
    // judge whether the disk is still misbehaving.
    const snapshotAfterRecovery = coord.getLastPersistError();
    expect(snapshotAfterRecovery).toEqual(snapshotAfterFailure!);
  });

  it("returns a copy — mutating it doesn't poison the internal state", () => {
    const persistence = makeFailingPersistence();
    const coord = makeCoordinator(persistence);
    persistence.shouldFail.value = true;
    coord.registerCompleted({
      url: "https://example.com/a.bin",
      filename: "a.bin",
      destPath: "/tmp/test-downloads/a.bin",
      totalBytes: 100,
    });

    const snapshot = coord.getLastPersistError()!;
    snapshot.message = "TAMPERED";
    snapshot.count = 999;

    const fresh = coord.getLastPersistError()!;
    expect(fresh.message).toBe("ENOSPC: no space left on device");
    expect(fresh.count).toBe(1);
  });
});
