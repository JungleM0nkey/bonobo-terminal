/**
 * Pure unit tests for LifecycleManager — exercised in isolation from the
 * coordinator so boot semantics (status reset, orphan-GC kick-off, persist
 * crash safety) can be pinned without spinning up the full event-emitter
 * graph. Follow-up F2 from `2026-05-11-downloadCoordinator-followups.md`.
 *
 * The lifecycle interacts with a `DownloadStore` only through two methods
 * (`insertFromDisk` + `list`), so we hand-roll a stub that records calls
 * deterministically without leaking event emits or persist callbacks.
 */

import { describe, it, expect } from "bun:test";
import { mkdtempSync, writeFileSync, existsSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  LifecycleManager,
  type CoordinatorPersistence,
} from "../../../services/downloadCoordinator/lifecycle.js";
import type { DownloadEntry } from "../../../services/downloadCoordinator/types.js";
import type { DownloadStore } from "../../../services/downloadCoordinator/downloadStore.js";

// ---------------------------------------------------------------------------
// Hand-rolled DownloadStore stub
// ---------------------------------------------------------------------------

interface StubStore {
  insertFromDisk: (entry: DownloadEntry) => void;
  list: () => DownloadEntry[];
  applyTerminalCapAfterBoot: () => number;
  readonly inserted: DownloadEntry[];
}

function makeStubStore(): StubStore {
  const inserted: DownloadEntry[] = [];
  return {
    inserted,
    insertFromDisk(entry) {
      inserted.push(entry);
    },
    list() {
      return [...inserted];
    },
    // Phase C4 added an LRU trim pass after boot. The stub leaves the
    // capacity unbounded — return 0 so no-eviction is the observed state.
    applyTerminalCapAfterBoot() {
      return 0;
    },
  };
}

function asStore(stub: StubStore): DownloadStore {
  // The lifecycle only invokes insertFromDisk + list. Cast through unknown so
  // the stub doesn't have to satisfy the full DownloadStore surface.
  return stub as unknown as DownloadStore;
}

// ---------------------------------------------------------------------------
// Persistence stubs
// ---------------------------------------------------------------------------

function makePersistence(initial: Record<string, unknown>[] = []): CoordinatorPersistence {
  return {
    load: () => [...initial],
    save: () => {
      /* no-op */
    },
  };
}

function makeFailingPersistence(message: string): CoordinatorPersistence {
  return {
    load: () => [],
    save: () => {
      throw new Error(message);
    },
  };
}

function makeEntry(overrides: Partial<DownloadEntry> = {}): DownloadEntry {
  return {
    id: crypto.randomUUID(),
    groupId: null,
    source: "easydl",
    url: "https://example.com/x",
    filename: "x.bin",
    destPath: "/tmp/x.bin",
    status: "complete",
    downloaded: 0,
    total: 0,
    speed: 0,
    percent: 0,
    startedAt: Date.now(),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// boot()
// ---------------------------------------------------------------------------

describe("LifecycleManager.boot — status reset", () => {
  it.each(["downloading", "queued", "paused", "verifying"] as const)(
    "rewrites in-flight status '%s' to 'error' with 'Server restarted'",
    (status) => {
      const entry = makeEntry({ status });
      const lifecycle = new LifecycleManager({
        persistence: makePersistence([entry as unknown as Record<string, unknown>]),
        downloadDir: "/tmp/bonobo-lifecycle-test",
        skipOrphanCleanup: true,
      });
      const store = makeStubStore();
      lifecycle.boot(asStore(store));

      expect(store.inserted).toHaveLength(1);
      expect(store.inserted[0]!.status).toBe("error");
      expect(store.inserted[0]!.error).toBe("Server restarted");
      expect(store.inserted[0]!.speed).toBe(0);
    },
  );

  it("leaves terminal entries (complete / error) untouched", () => {
    const c = makeEntry({ status: "complete" });
    const e = makeEntry({ status: "error", error: "prior failure" });
    const lifecycle = new LifecycleManager({
      persistence: makePersistence([
        c as unknown as Record<string, unknown>,
        e as unknown as Record<string, unknown>,
      ]),
      downloadDir: "/tmp/bonobo-lifecycle-test",
      skipOrphanCleanup: true,
    });
    const store = makeStubStore();
    lifecycle.boot(asStore(store));

    expect(store.inserted).toHaveLength(2);
    const byId = new Map(store.inserted.map((x) => [x.id, x]));
    expect(byId.get(c.id)!.status).toBe("complete");
    expect(byId.get(e.id)!.status).toBe("error");
    expect(byId.get(e.id)!.error).toBe("prior failure");
  });
});

describe("LifecycleManager.boot — orphan GC gating", () => {
  it("with skipOrphanCleanup: true does not delete chunk files in downloadDir", () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), "bonobo-lifecycle-skip-"));
    try {
      const chunk = join(tmpRoot, "orphan.bin.0");
      writeFileSync(chunk, "stale chunk");
      // Backdate so runOrphanCleanup would otherwise be eligible to delete it
      // (the GC pass has a MIN_AGE_MS filter). Setting mtime well in the past
      // proves the file survives strictly because boot skipped the pass.
      const past = (Date.now() - 60 * 60 * 1000) / 1000;
      utimesSync(chunk, past, past);

      const lifecycle = new LifecycleManager({
        persistence: makePersistence(),
        downloadDir: tmpRoot,
        skipOrphanCleanup: true,
      });
      lifecycle.boot(asStore(makeStubStore()));

      expect(existsSync(chunk)).toBe(true);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("completes silently when downloadDir does not exist (orphan cleanup is best-effort)", () => {
    const lifecycle = new LifecycleManager({
      persistence: makePersistence(),
      downloadDir: join(tmpdir(), "bonobo-lifecycle-missing-" + Date.now()),
      // Leave skipOrphanCleanup unset so runOrphanCleanup actually runs.
    });
    expect(() => lifecycle.boot(asStore(makeStubStore()))).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// persist()
// ---------------------------------------------------------------------------

describe("LifecycleManager.persist — success path", () => {
  it("does not populate getLastPersistError", () => {
    const lifecycle = new LifecycleManager({
      persistence: makePersistence(),
      downloadDir: "/tmp/bonobo-lifecycle-test",
      skipOrphanCleanup: true,
    });

    lifecycle.persist([]);
    lifecycle.persist([makeEntry({ status: "complete" })]);
    expect(lifecycle.getLastPersistError()).toBeNull();
  });
});

describe("LifecycleManager.persist — failure path", () => {
  it("captures the error message and a recent timestamp on the first failure", () => {
    const lifecycle = new LifecycleManager({
      persistence: makeFailingPersistence("ENOSPC: no space left on device"),
      downloadDir: "/tmp/bonobo-lifecycle-test",
      skipOrphanCleanup: true,
    });

    const before = Date.now();
    lifecycle.persist([]);
    const after = Date.now();

    const snapshot = lifecycle.getLastPersistError();
    expect(snapshot).not.toBeNull();
    expect(snapshot!.message).toBe("ENOSPC: no space left on device");
    expect(snapshot!.count).toBe(1);
    expect(snapshot!.at).toBeGreaterThanOrEqual(before);
    expect(snapshot!.at).toBeLessThanOrEqual(after);
  });

  it("increments count and keeps `at` monotonic across repeated failures", async () => {
    const lifecycle = new LifecycleManager({
      persistence: makeFailingPersistence("EACCES: permission denied"),
      downloadDir: "/tmp/bonobo-lifecycle-test",
      skipOrphanCleanup: true,
    });

    lifecycle.persist([]);
    const first = lifecycle.getLastPersistError()!;
    // Yield a tick so Date.now() can advance even on fast hosts.
    await new Promise((r) => setImmediate(r));
    lifecycle.persist([]);
    const second = lifecycle.getLastPersistError()!;
    await new Promise((r) => setImmediate(r));
    lifecycle.persist([]);
    const third = lifecycle.getLastPersistError()!;

    expect(first.count).toBe(1);
    expect(second.count).toBe(2);
    expect(third.count).toBe(3);
    expect(second.at).toBeGreaterThanOrEqual(first.at);
    expect(third.at).toBeGreaterThanOrEqual(second.at);
  });

  it("is sticky — a successful persist after a failure leaves the snapshot in place", () => {
    let shouldFail = true;
    const lifecycle = new LifecycleManager({
      persistence: {
        load: () => [],
        save: () => {
          if (shouldFail) throw new Error("disk on fire");
        },
      },
      downloadDir: "/tmp/bonobo-lifecycle-test",
      skipOrphanCleanup: true,
    });

    lifecycle.persist([]);
    const failureSnapshot = lifecycle.getLastPersistError();
    expect(failureSnapshot).not.toBeNull();

    shouldFail = false;
    lifecycle.persist([]);
    const recoverySnapshot = lifecycle.getLastPersistError();
    expect(recoverySnapshot).toEqual(failureSnapshot!);
  });
});
