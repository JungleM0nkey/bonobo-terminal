/**
 * Tests for transport/easydl.ts
 *
 * These use the `factory` DI seam to inject fake EasyDL instances.
 * No module mocking — this is the project pattern.
 */

import { describe, it, expect } from "bun:test";
import { EventEmitter } from "events";
import { startEasyDL } from "../../../../services/downloadCoordinator/transport/easydl.js";
import type {
  EasyDLLike,
  EasyDLTransportOptions,
  TransportCallbacks,
} from "../../../../services/downloadCoordinator/transport/easydl.js";

// ---------------------------------------------------------------------------
// Fake EasyDL instance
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

  // Convenience helpers to simulate events
  emitMetadata(size: number, savedFilePath: string) {
    this.emit("metadata", { size, savedFilePath });
  }

  emitProgress(bytes: number, speed: number, percentage: number) {
    this.emit("progress", {
      total: { bytes, speed, percentage },
    });
  }

  emitEnd() {
    this.emit("end");
  }

  emitError(msg: string) {
    this.emit("error", new Error(msg));
  }
}

// ---------------------------------------------------------------------------
// Helper to build test opts + callbacks
// ---------------------------------------------------------------------------

function makeOpts(overrides: Partial<EasyDLTransportOptions> = {}): {
  opts: EasyDLTransportOptions;
  fake: FakeEasyDL;
} {
  const fake = new FakeEasyDL();
  const opts: EasyDLTransportOptions = {
    url: "https://example.com/file.bin",
    destPath: "/tmp/file.bin",
    factory: () => fake,
    ...overrides,
  };
  return { opts, fake };
}

function makeCallbacks(): TransportCallbacks & {
  metadata: Array<{ totalBytes: number; savedFilePath: string }>;
  progress: Array<{ downloaded: number; total: number; speed: number; percent: number }>;
  completed: boolean;
  errors: string[];
  sizeLimitExceeded: Array<{ sizeBytes: number; limitBytes: number }>;
} {
  const cb = {
    metadata: [] as Array<{ totalBytes: number; savedFilePath: string }>,
    progress: [] as Array<{ downloaded: number; total: number; speed: number; percent: number }>,
    completed: false,
    errors: [] as string[],
    sizeLimitExceeded: [] as Array<{ sizeBytes: number; limitBytes: number }>,

    onMetadata(meta: { totalBytes: number; savedFilePath: string }) {
      cb.metadata.push(meta);
    },
    onProgress(p: { downloaded: number; total: number; speed: number; percent: number }) {
      cb.progress.push(p);
    },
    onComplete() {
      cb.completed = true;
    },
    onError(err: Error) {
      cb.errors.push(err.message);
    },
    onSizeLimitExceeded(sizeBytes: number, limitBytes: number) {
      cb.sizeLimitExceeded.push({ sizeBytes, limitBytes });
    },
  };
  return cb;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("startEasyDL", () => {
  describe("1. Basic setup", () => {
    it("calls factory with url and destPath, calls start()", () => {
      const { opts, fake } = makeOpts();
      const cb = makeCallbacks();
      startEasyDL(opts, cb);
      expect(fake.started).toBe(true);
    });

    it("returns a handle with cancel()", () => {
      const { opts } = makeOpts();
      const handle = startEasyDL(opts, makeCallbacks());
      expect(typeof handle.cancel).toBe("function");
    });
  });

  describe("2. metadata event", () => {
    it("calls onMetadata with totalBytes and savedFilePath", () => {
      const { opts, fake } = makeOpts();
      const cb = makeCallbacks();
      startEasyDL(opts, cb);

      fake.emitMetadata(1_000_000, "/tmp/file.bin");

      expect(cb.metadata).toHaveLength(1);
      expect(cb.metadata[0].totalBytes).toBe(1_000_000);
      expect(cb.metadata[0].savedFilePath).toBe("/tmp/file.bin");
    });
  });

  describe("3. progress event", () => {
    it("calls onProgress with correct fields", () => {
      const { opts, fake } = makeOpts();
      const cb = makeCallbacks();
      startEasyDL(opts, cb);

      fake.emitMetadata(1_000_000, "/tmp/file.bin");
      fake.emitProgress(500_000, 100_000, 0.5);

      expect(cb.progress).toHaveLength(1);
      expect(cb.progress[0].downloaded).toBe(500_000);
      expect(cb.progress[0].speed).toBe(100_000);
      // percent = Math.round(0.5 * 100) / 100 = 50
      expect(cb.progress[0].percent).toBe(50);
    });

    it("rounds percent to 0.01 precision", () => {
      const { opts, fake } = makeOpts();
      const cb = makeCallbacks();
      startEasyDL(opts, cb);

      fake.emitMetadata(1_000_000, "/tmp/file.bin");
      fake.emitProgress(453_210, 100_000, 0.45321);

      expect(cb.progress[0].percent).toBe(45.32);
    });
  });

  describe("4. end event", () => {
    it("calls onComplete", () => {
      const { opts, fake } = makeOpts();
      const cb = makeCallbacks();
      startEasyDL(opts, cb);

      fake.emitMetadata(1_000_000, "/tmp/file.bin");
      fake.emitEnd();

      expect(cb.completed).toBe(true);
    });
  });

  describe("5. error event", () => {
    it("calls onError with the error message", () => {
      const { opts, fake } = makeOpts();
      const cb = makeCallbacks();
      startEasyDL(opts, cb);

      fake.emitError("Network timeout");

      expect(cb.errors).toHaveLength(1);
      expect(cb.errors[0]).toBe("Network timeout");
    });
  });

  describe("6. Size limit exceeded", () => {
    it("calls onSizeLimitExceeded when metadata size > maxBytes, does NOT call onMetadata", () => {
      const { opts, fake } = makeOpts({ maxBytes: 1_000_000 }); // 1 MB limit
      const cb = makeCallbacks();
      startEasyDL(opts, cb);

      fake.emitMetadata(2_000_000_000, "/tmp/file.bin"); // 2 GB

      expect(cb.sizeLimitExceeded).toHaveLength(1);
      expect(cb.sizeLimitExceeded[0].sizeBytes).toBe(2_000_000_000);
      expect(cb.sizeLimitExceeded[0].limitBytes).toBe(1_000_000);
      // onMetadata should NOT have been called
      expect(cb.metadata).toHaveLength(0);
    });

    it("calls destroy() on the underlying EasyDL when size limit exceeded", () => {
      const { opts, fake } = makeOpts({ maxBytes: 1_000_000 });
      startEasyDL(opts, makeCallbacks());

      fake.emitMetadata(2_000_000_000, "/tmp/file.bin");

      expect(fake.destroyed).toBe(true);
    });
  });

  describe("7. cancel()", () => {
    it("calls destroy() on the underlying EasyDL", () => {
      const { opts, fake } = makeOpts();
      const handle = startEasyDL(opts, makeCallbacks());

      handle.cancel();

      expect(fake.destroyed).toBe(true);
    });

    it("is idempotent — double cancel does not throw", () => {
      const { opts } = makeOpts();
      const handle = startEasyDL(opts, makeCallbacks());

      expect(() => {
        handle.cancel();
        handle.cancel();
      }).not.toThrow();
    });
  });

  describe("8. extraHeaders forwarded to factory", () => {
    it("passes extraHeaders in options to the factory", () => {
      let capturedOpts: unknown;
      const fake = new FakeEasyDL();
      const opts: EasyDLTransportOptions = {
        url: "https://example.com/file.bin",
        destPath: "/tmp/file.bin",
        extraHeaders: { Authorization: "Bearer token123" },
        factory: (_url, _dest, factoryOpts) => {
          capturedOpts = factoryOpts;
          return fake;
        },
      };

      startEasyDL(opts, makeCallbacks());

      // The factory opts should contain httpOptions.headers with the extraHeaders
      expect(capturedOpts).toBeDefined();
      expect((capturedOpts as { httpOptions?: { headers?: Record<string, string> } }).httpOptions?.headers).toEqual({
        Authorization: "Bearer token123",
      });
    });

    it("does not include httpOptions when extraHeaders is absent", () => {
      let capturedOpts: unknown;
      const fake = new FakeEasyDL();
      const opts: EasyDLTransportOptions = {
        url: "https://example.com/file.bin",
        destPath: "/tmp/file.bin",
        factory: (_url, _dest, factoryOpts) => {
          capturedOpts = factoryOpts;
          return fake;
        },
      };

      startEasyDL(opts, makeCallbacks());

      expect((capturedOpts as { httpOptions?: unknown }).httpOptions).toBeUndefined();
    });
  });
});
