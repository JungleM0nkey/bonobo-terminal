import { describe, it, expect, beforeAll, beforeEach, mock } from "bun:test";

// Capture the options html-to-image was called with so we can assert on
// pixelRatio + skipFonts. Mock is replaced per-test via toBlobMock.
let lastToBlobOpts: Record<string, unknown> | undefined;
mock.module("html-to-image", () => ({
  toBlob: async (_el: unknown, opts: Record<string, unknown>) => {
    lastToBlobOpts = opts;
    return new Blob([Uint8Array.from([137, 80, 78, 71])], { type: "image/png" });
  },
}));

mock.module("@bonobo/shared-schemas", () => ({
  ScreenshotListSchema: { parse: (x: unknown) => x, safeParse: (x: unknown) => ({ success: true, data: x }) },
  DeleteAllScreenshotsSchema: { parse: (x: unknown) => x, safeParse: (x: unknown) => ({ success: true, data: x }) },
}));

type FetchCall = { url: string; init: RequestInit };
let fetchCalls: FetchCall[] = [];

beforeAll(() => {
  (globalThis as { document?: unknown }).document = {
    documentElement: {} as HTMLElement,
  };
  (globalThis as { getComputedStyle?: unknown }).getComputedStyle = () => ({
    getPropertyValue: () => "#111",
  });
  (globalThis as { localStorage?: unknown }).localStorage = {
    store: new Map<string, string>(),
    getItem(key: string) { return this.store.get(key) ?? null; },
    setItem(key: string, val: string) { this.store.set(key, val); },
    removeItem(key: string) { this.store.delete(key); },
  };
});

beforeEach(() => {
  fetchCalls = [];
  lastToBlobOpts = undefined;
  (globalThis as { fetch: typeof fetch }).fetch = (async (
    url: string,
    init: RequestInit,
  ) => {
    fetchCalls.push({ url, init });
    return new Response(
      JSON.stringify({
        id: "abc123",
        filename: "screenshot.png",
        createdAt: 0,
        size: 4,
      }),
      { status: 201, headers: { "Content-Type": "application/json" } },
    );
  }) as unknown as typeof fetch;
  // Default secure-context globals (overridden per-test as needed)
  (globalThis as { window?: unknown }).window = { isSecureContext: true };
  (globalThis as { ClipboardItem?: unknown }).ClipboardItem = class {
    constructor(public data: unknown) {}
  };
  (globalThis as { navigator?: unknown }).navigator = {
    clipboard: { write: async () => {} },
  };
});

const { captureScreenshot } = await import("../screenshotService");

describe("captureScreenshot", () => {
  it("passes pixelRatio:1 + skipFonts:true to html-to-image", async () => {
    await captureScreenshot({} as HTMLElement, "test-conv");

    expect(lastToBlobOpts).toBeDefined();
    expect(lastToBlobOpts?.pixelRatio).toBe(1);
    expect(lastToBlobOpts?.skipFonts).toBe(true);
  });

  it("returns clipboard:'copied' on secure context with working clipboard", async () => {
    let clipboardWriteCalls = 0;
    (globalThis as { window?: unknown }).window = { isSecureContext: true };
    (globalThis as { ClipboardItem?: unknown }).ClipboardItem = class {
      constructor(public data: unknown) {}
    };
    (globalThis as { navigator?: unknown }).navigator = {
      clipboard: { write: async () => { clipboardWriteCalls += 1; } },
    };

    const result = await captureScreenshot({} as HTMLElement, "test-conv");

    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].url).toBe("/api/screenshots");
    expect(clipboardWriteCalls).toBe(1);
    expect(result.entry.id).toBe("abc123");
    expect(result.clipboard).toBe("copied");
  });

  it("returns clipboard:'skipped' on insecure context (HTTP LAN URL) without throwing", async () => {
    (globalThis as { window?: unknown }).window = { isSecureContext: false };
    (globalThis as { navigator?: unknown }).navigator = {};
    (globalThis as { ClipboardItem?: unknown }).ClipboardItem = undefined;

    const result = await captureScreenshot({} as HTMLElement, "test-conv");

    expect(fetchCalls).toHaveLength(1);
    expect(result.entry.id).toBe("abc123");
    expect(result.clipboard).toBe("skipped");
  });

  it("returns clipboard:'failed' when clipboard.write rejects, without throwing", async () => {
    (globalThis as { window?: unknown }).window = { isSecureContext: true };
    (globalThis as { ClipboardItem?: unknown }).ClipboardItem = class {
      constructor(public data: unknown) {}
    };
    (globalThis as { navigator?: unknown }).navigator = {
      clipboard: {
        write: async () => { throw new Error("NotAllowedError"); },
      },
    };

    const result = await captureScreenshot({} as HTMLElement, "test-conv");

    expect(fetchCalls).toHaveLength(1);
    expect(result.entry.id).toBe("abc123");
    expect(result.clipboard).toBe("failed");
  });

  it("throws when the server upload fails (screenshot itself failed)", async () => {
    (globalThis as { window?: unknown }).window = { isSecureContext: true };
    (globalThis as { ClipboardItem?: unknown }).ClipboardItem = class {
      constructor(public data: unknown) {}
    };
    (globalThis as { navigator?: unknown }).navigator = {
      clipboard: { write: async () => {} },
    };
    (globalThis as { fetch: typeof fetch }).fetch = (async () =>
      new Response("nope", { status: 500 })) as unknown as typeof fetch;

    let thrown: unknown;
    try {
      await captureScreenshot({} as HTMLElement, "test-conv");
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message.toLowerCase()).toContain("save");
  });
});
