/**
 * Tests for transport/fetchStream.ts
 *
 * Uses the factory DI seam to inject fake Responses so no real network is
 * hit. Mirrors the easydl.test.ts patterns: fakes built locally, callbacks
 * captured in plain arrays, no module mocking.
 */

import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { existsSync, rmSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createFetchStreamTransport,
  NotImplementedError,
} from "../../../../services/downloadCoordinator/transport/fetchStream.js";
import type {
  FetchStreamTransportOptions,
  FetchStreamFactory,
} from "../../../../services/downloadCoordinator/transport/fetchStream.js";
import type { TransportCallbacks } from "../../../../services/downloadCoordinator/transport/easydl.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeCallbacks(): TransportCallbacks & {
  metadata: Array<{ totalBytes: number; savedFilePath: string }>;
  progress: Array<{ downloaded: number; total: number; speed: number; percent: number }>;
  completed: number;
  errors: string[];
  sizeLimitExceeded: Array<{ sizeBytes: number; limitBytes: number }>;
} {
  const cb = {
    metadata: [] as Array<{ totalBytes: number; savedFilePath: string }>,
    progress: [] as Array<{ downloaded: number; total: number; speed: number; percent: number }>,
    completed: 0,
    errors: [] as string[],
    sizeLimitExceeded: [] as Array<{ sizeBytes: number; limitBytes: number }>,

    onMetadata(meta: { totalBytes: number; savedFilePath: string }) {
      cb.metadata.push(meta);
    },
    onProgress(p: { downloaded: number; total: number; speed: number; percent: number }) {
      cb.progress.push(p);
    },
    onComplete() {
      cb.completed += 1;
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

/** Build a Response whose body emits the supplied chunks one at a time. */
function makeResponse(opts: {
  status?: number;
  statusText?: string;
  contentLength?: number | null;
  chunks: Uint8Array[];
  /** Resolves at the start of each chunk read — lets tests pause the stream. */
  beforeChunk?: (i: number) => Promise<void> | void;
}): Response {
  const chunks = opts.chunks;
  const headers = new Headers();
  if (opts.contentLength !== null && opts.contentLength !== undefined) {
    headers.set("content-length", String(opts.contentLength));
  }
  let i = 0;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (opts.beforeChunk) {
        await opts.beforeChunk(i);
      }
      if (i >= chunks.length) {
        controller.close();
        return;
      }
      controller.enqueue(chunks[i]);
      i += 1;
    },
  });
  return new Response(stream, {
    status: opts.status ?? 200,
    statusText: opts.statusText ?? "OK",
    headers,
  });
}

function bytes(n: number, fill = 0x41): Uint8Array {
  const a = new Uint8Array(n);
  a.fill(fill);
  return a;
}

// Tmp file-tracking so each test cleans up after itself
let tmpDir: string;
let destPath: string;

function makeOpts(overrides: Partial<FetchStreamTransportOptions> = {}): FetchStreamTransportOptions {
  return {
    url: "https://example.com/file.bin",
    destPath,
    ...overrides,
  };
}

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "fetch-stream-test-"));
  destPath = join(tmpDir, "file.bin");
});

afterEach(() => {
  try {
    rmSync(tmpDir, { recursive: true, force: true });
  } catch {
    // best effort
  }
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("createFetchStreamTransport", () => {
  describe("metadata", () => {
    it("fires onMetadata exactly once with content-length and dest path", async () => {
      const cb = makeCallbacks();
      const factory: FetchStreamFactory = () =>
        makeResponse({ contentLength: 4, chunks: [bytes(4)] });

      const handle = createFetchStreamTransport(makeOpts({ factory }), cb);
      // wait for stream to drain
      await waitFor(() => cb.completed > 0);

      expect(cb.metadata).toHaveLength(1);
      expect(cb.metadata[0].totalBytes).toBe(4);
      expect(cb.metadata[0].savedFilePath).toBe(destPath);
      expect(typeof handle.cancel).toBe("function");
    });

    it("falls back to expectedBytes when content-length is absent", async () => {
      const cb = makeCallbacks();
      const factory: FetchStreamFactory = () =>
        makeResponse({ contentLength: null, chunks: [bytes(8)] });

      createFetchStreamTransport(makeOpts({ factory, expectedBytes: 8 }), cb);
      await waitFor(() => cb.completed > 0);

      expect(cb.metadata).toHaveLength(1);
      expect(cb.metadata[0].totalBytes).toBe(8);
    });
  });

  describe("progress throttling", () => {
    it("always reports the first progress event then respects the interval", async () => {
      const cb = makeCallbacks();
      // Many small chunks should not produce many progress events when the
      // throttle window is wide; we expect first + maybe a couple more.
      const chunks = Array.from({ length: 50 }, () => bytes(10));
      const factory: FetchStreamFactory = () =>
        makeResponse({ contentLength: 500, chunks });

      createFetchStreamTransport(
        makeOpts({ factory, progressIntervalMs: 60_000 }),
        cb,
      );
      await waitFor(() => cb.completed > 0);

      // First progress always fires; with a 60s window only that one should
      // make it through during the synchronous fast-path.
      expect(cb.progress.length).toBeGreaterThanOrEqual(1);
      expect(cb.progress.length).toBeLessThan(50);
      expect(cb.progress[0].downloaded).toBe(10);
    });
  });

  describe("size limit", () => {
    it("rejects via content-length before streaming and removes nothing it didn't write", async () => {
      const cb = makeCallbacks();
      const factory: FetchStreamFactory = () =>
        makeResponse({ contentLength: 5_000, chunks: [bytes(100)] });

      createFetchStreamTransport(
        makeOpts({ factory, maxBytes: 1_000 }),
        cb,
      );
      await waitFor(() => cb.sizeLimitExceeded.length > 0);

      expect(cb.sizeLimitExceeded).toHaveLength(1);
      expect(cb.sizeLimitExceeded[0].sizeBytes).toBe(5_000);
      expect(cb.sizeLimitExceeded[0].limitBytes).toBe(1_000);
      expect(cb.metadata).toHaveLength(0);
      expect(cb.completed).toBe(0);
    });

    it("rejects mid-stream when running total exceeds maxBytes and removes partial file", async () => {
      const cb = makeCallbacks();
      // No content-length so the limit check kicks in mid-stream.
      const factory: FetchStreamFactory = () =>
        makeResponse({
          contentLength: null,
          chunks: [bytes(400), bytes(400), bytes(400)],
        });

      createFetchStreamTransport(
        makeOpts({ factory, maxBytes: 1_000 }),
        cb,
      );
      await waitFor(() => cb.sizeLimitExceeded.length > 0);

      expect(cb.sizeLimitExceeded).toHaveLength(1);
      // 400 + 400 + 400 = 1200 > 1000
      expect(cb.sizeLimitExceeded[0].sizeBytes).toBe(1_200);
      // partial file must not exist
      expect(existsSync(destPath)).toBe(false);
    });
  });

  describe("cancel during stream", () => {
    it("aborts the fetch, removes partial file, and stops progress callbacks", async () => {
      const cb = makeCallbacks();
      let releaseSecondChunk: (() => void) | null = null;
      const gate = new Promise<void>((r) => {
        releaseSecondChunk = r;
      });
      const factory: FetchStreamFactory = (_url, init) => {
        return makeResponse({
          contentLength: 2_000,
          chunks: [bytes(1_000), bytes(1_000)],
          beforeChunk: async (i) => {
            if (i === 1) {
              // hold the second chunk until the test releases the gate
              await gate;
              if (init.signal.aborted) {
                throw new DOMException("aborted", "AbortError");
              }
            }
          },
        });
      };

      const handle = createFetchStreamTransport(makeOpts({ factory }), cb);

      // Wait for first chunk + metadata to land
      await waitFor(() => cb.metadata.length > 0 && cb.progress.length > 0);

      handle.cancel();
      releaseSecondChunk?.();

      // Give the suppressed abort time to settle
      await delay(20);

      expect(cb.completed).toBe(0);
      expect(cb.errors).toHaveLength(0); // cancel suppresses error reporting
      expect(existsSync(destPath)).toBe(false);
    });

    it("cancel is idempotent", async () => {
      const cb = makeCallbacks();
      const factory: FetchStreamFactory = () =>
        makeResponse({ contentLength: 4, chunks: [bytes(4)] });

      const handle = createFetchStreamTransport(makeOpts({ factory }), cb);
      handle.cancel();
      handle.cancel(); // should not throw
      expect(true).toBe(true);
    });
  });

  describe("error during stream", () => {
    it("reports onError and removes partial file when fetch rejects", async () => {
      const cb = makeCallbacks();
      const factory: FetchStreamFactory = () => {
        throw new Error("network unreachable");
      };

      createFetchStreamTransport(makeOpts({ factory }), cb);
      await waitFor(() => cb.errors.length > 0);

      expect(cb.errors[0]).toBe("network unreachable");
      expect(cb.completed).toBe(0);
      expect(existsSync(destPath)).toBe(false);
    });

    it("reports onError when response status is not OK", async () => {
      const cb = makeCallbacks();
      const factory: FetchStreamFactory = () =>
        new Response("nope", { status: 404, statusText: "Not Found" });

      createFetchStreamTransport(makeOpts({ factory }), cb);
      await waitFor(() => cb.errors.length > 0);

      expect(cb.errors[0]).toContain("404");
      expect(existsSync(destPath)).toBe(false);
    });

    it("reports onError when the response stream errors mid-flight", async () => {
      const cb = makeCallbacks();
      const factory: FetchStreamFactory = () => {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(bytes(10));
            controller.error(new Error("stream broke"));
          },
        });
        const headers = new Headers();
        headers.set("content-length", "100");
        return new Response(stream, { status: 200, headers });
      };

      createFetchStreamTransport(makeOpts({ factory }), cb);
      await waitFor(() => cb.errors.length > 0);

      expect(cb.errors[0]).toContain("stream broke");
      expect(cb.completed).toBe(0);
      expect(existsSync(destPath)).toBe(false);
    });
  });

  describe("completion", () => {
    it("fires onComplete exactly once after stream end", async () => {
      const cb = makeCallbacks();
      const factory: FetchStreamFactory = () =>
        makeResponse({ contentLength: 6, chunks: [bytes(3), bytes(3)] });

      createFetchStreamTransport(makeOpts({ factory }), cb);
      await waitFor(() => cb.completed > 0);

      // give any straggling callbacks time to land
      await delay(10);
      expect(cb.completed).toBe(1);
      expect(cb.errors).toHaveLength(0);
      expect(existsSync(destPath)).toBe(true);
    });
  });

  describe("pause / resume", () => {
    it("pause throws NotImplementedError", async () => {
      const cb = makeCallbacks();
      const factory: FetchStreamFactory = () =>
        makeResponse({ contentLength: 4, chunks: [bytes(4)] });

      const handle = createFetchStreamTransport(makeOpts({ factory }), cb);
      expect(() => handle.pause?.()).toThrow(NotImplementedError);
      handle.cancel();
    });

    it("resume throws NotImplementedError", async () => {
      const cb = makeCallbacks();
      const factory: FetchStreamFactory = () =>
        makeResponse({ contentLength: 4, chunks: [bytes(4)] });

      const handle = createFetchStreamTransport(makeOpts({ factory }), cb);
      expect(() => handle.resume?.()).toThrow(NotImplementedError);
      handle.cancel();
    });
  });
});

// ---------------------------------------------------------------------------
// Tiny async helpers — avoids leaning on real timers in production code.
// ---------------------------------------------------------------------------

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitFor(predicate: () => boolean, timeoutMs = 1_000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error("waitFor timed out");
    }
    await delay(2);
  }
}
