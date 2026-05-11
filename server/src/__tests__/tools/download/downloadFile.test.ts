/**
 * Tests for tools/download/downloadFile.ts (Task 7).
 *
 * Stubs the downloadCoordinator singleton so we can drive the lifecycle
 * deterministically without real fetch / EasyDL. Pre-flight HEAD is also
 * stubbed via globalThis.fetch.
 */

import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";
import { EventEmitter } from "events";

// ---------------------------------------------------------------------------
// Fake downloadCoordinator — minimum surface used by downloadFile.ts
// ---------------------------------------------------------------------------

interface FakeEntry {
  id: string;
  filename: string;
  destPath: string;
  url: string;
  status: "queued" | "downloading" | "complete" | "error";
  total: number;
  percent: number;
  error?: string;
}

class FakeManager extends EventEmitter {
  public entries = new Map<string, FakeEntry>();
  public cancelCalled: string[] = [];
  /** Resolves the promise returned by the next waitForCompletion call. */
  public _waitResolve: ((entry: FakeEntry) => void) | null = null;
  public _waitReject: ((err: Error) => void) | null = null;
  public _waitSignal: AbortSignal | undefined;

  async startDownload(url: string, filename?: string): Promise<FakeEntry> {
    const entry: FakeEntry = {
      id: "fake-id-1",
      filename: filename ?? "file.bin",
      destPath: `/tmp/${filename ?? "file.bin"}`,
      url,
      status: "queued",
      total: 0,
      percent: 0,
    };
    this.entries.set(entry.id, entry);
    return entry;
  }

  getDownload(id: string): FakeEntry | null {
    return this.entries.get(id) ?? null;
  }

  cancelDownload(id: string): boolean {
    this.cancelCalled.push(id);
    this.entries.delete(id);
    this.emit("removed", id);
    return true;
  }

  waitForCompletion(id: string, opts?: { signal?: AbortSignal }): Promise<FakeEntry> {
    this._waitSignal = opts?.signal;
    return new Promise<FakeEntry>((resolve, reject) => {
      this._waitResolve = resolve;
      this._waitReject = reject;
      // Mirror the real coordinator's signal-driven cancel
      if (opts?.signal) {
        opts.signal.addEventListener("abort", () => {
          this.cancelDownload(id);
          reject(new DOMException("The operation was aborted", "AbortError"));
        }, { once: true });
      }
    });
  }
}

let fake: FakeManager;

mock.module("../../../services/downloadCoordinator/index.js", () => ({
  get downloadCoordinator() {
    return fake;
  },
}));

// Stub global fetch for the HEAD pre-flight (tests don't hit network).
const realFetch = globalThis.fetch;
beforeEach(() => {
  fake = new FakeManager();
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    if (init?.method === "HEAD") {
      const headers = new Headers();
      headers.set("content-length", "1024");
      return new Response(null, { status: 200, headers });
    }
    throw new Error(`Unstubbed fetch call: ${String(_url)}`);
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

// Import the handler (this triggers registerTool); rely on the import being
// resolved AFTER the module mock is set up above.
import "../../../tools/download/downloadFile.js";
import * as toolExec from "../../../services/tools/toolExecutor.js";

async function callDownloadFile(
  args: Record<string, unknown>,
  options?: { signal?: AbortSignal },
): Promise<string> {
  const toolCall = { id: "tc-1", name: "download_file", arguments: args };
  const result = await toolExec.executeTool("test-conv", toolCall, undefined, {
    skipApproval: true,
    signal: options?.signal,
  });
  return String(result.content ?? "");
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("download_file tool (post-Task 7 migration)", () => {
  it("rejects non-http(s) URLs", async () => {
    const out = await callDownloadFile({ url: "ftp://example.com/file.bin" });
    expect(out).toContain("Error: URL must start with http:// or https://");
  });

  it("returns success message when waitForCompletion resolves", async () => {
    const callPromise = callDownloadFile({
      url: "https://example.com/file.bin",
      filename: "file.bin",
    });

    // Wait until the handler has registered + called waitForCompletion
    await waitFor(() => fake._waitResolve !== null);

    const entry = fake.entries.get("fake-id-1")!;
    entry.total = 2 * 1024 * 1024;
    entry.status = "complete";
    fake._waitResolve!(entry);

    const out = await callPromise;
    expect(out).toContain("Downloaded: file.bin");
    expect(out).toContain("(2.0 MB)");
    expect(out).toContain("/tmp/file.bin");
  });

  it("propagates error message when waitForCompletion rejects", async () => {
    const callPromise = callDownloadFile({ url: "https://example.com/file.bin" });
    await waitFor(() => fake._waitReject !== null);

    fake._waitReject!(new Error("Download fake-id-1 failed: HTTP 500 Internal Server Error"));

    const out = await callPromise;
    // Coordinator's "Download <id> failed: " prefix is stripped, replaced
    // with the tool's user-facing prefix.
    expect(out).toBe("Error: Download failed — HTTP 500 Internal Server Error");
  });

  it("returns 'Download cancelled' when context.signal aborts", async () => {
    const ac = new AbortController();
    const callPromise = callDownloadFile(
      { url: "https://example.com/file.bin" },
      { signal: ac.signal },
    );

    await waitFor(() => fake._waitResolve !== null);

    ac.abort();

    const out = await callPromise;
    expect(out).toBe("Error: Download cancelled");
    expect(fake.cancelCalled).toContain("fake-id-1");
  });

  it("returns 'Download cancelled' when waitForCompletion rejects with cancellation message", async () => {
    const callPromise = callDownloadFile({ url: "https://example.com/file.bin" });
    await waitFor(() => fake._waitReject !== null);

    fake._waitReject!(new Error("Download fake-id-1 was cancelled"));

    const out = await callPromise;
    expect(out).toBe("Error: Download cancelled");
  });

  it("removes the progress listener after completion (no leak)", async () => {
    const before = fake.listenerCount("update");
    const callPromise = callDownloadFile({ url: "https://example.com/file.bin" });
    await waitFor(() => fake._waitResolve !== null);

    expect(fake.listenerCount("update")).toBeGreaterThan(before);

    const entry = fake.entries.get("fake-id-1")!;
    entry.status = "complete";
    fake._waitResolve!(entry);
    await callPromise;

    expect(fake.listenerCount("update")).toBe(before);
  });
});

// ---------------------------------------------------------------------------
// Helpers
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
