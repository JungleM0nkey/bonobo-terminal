import { describe, it, expect, beforeAll, beforeEach, mock } from "bun:test";

// Capture the options snapDOM was called with so we can assert on scale +
// embedFonts mapping from our quality presets.
let lastSnapdomOpts: Record<string, unknown> | undefined;
let lastToBlobOpts: Record<string, unknown> | undefined;
mock.module("@zumer/snapdom", () => ({
  snapdom: async (_el: unknown, opts: Record<string, unknown>) => {
    lastSnapdomOpts = opts;
    return {
      toBlob: async (blobOpts: Record<string, unknown>) => {
        lastToBlobOpts = blobOpts;
        const type =
          typeof blobOpts?.type === "string"
            ? blobOpts.type === "jpeg" || blobOpts.type === "jpg"
              ? "image/jpeg"
              : "image/png"
            : "image/png";
        return new Blob([Uint8Array.from([137, 80, 78, 71])], { type });
      },
    };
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
  lastSnapdomOpts = undefined;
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

const FAST_PNG = { quality: "fast", format: "png", saveServer: true, copyClipboard: true } as const;
const BEST_JPEG = { quality: "best", format: "jpeg", saveServer: true, copyClipboard: true } as const;

describe("captureScreenshot", () => {
  it("Fast preset → scale 1, embedFonts false (latency-optimized)", async () => {
    await captureScreenshot({} as HTMLElement, FAST_PNG, "test-conv");

    expect(lastSnapdomOpts).toBeDefined();
    expect(lastSnapdomOpts?.scale).toBe(1);
    expect(lastSnapdomOpts?.embedFonts).toBe(false);
    expect(lastToBlobOpts?.type).toBe("png");
  });

  it("Best preset + JPEG → scale floor 2, embedFonts true, JPEG quality 0.95", async () => {
    // Test env has no window.devicePixelRatio, so the Math.max(2, dpr=1)
    // floor lands on exactly 2 — same expectation as before the DPR fix.
    await captureScreenshot({} as HTMLElement, BEST_JPEG, "test-conv");

    expect(lastSnapdomOpts?.scale).toBe(2);
    expect(lastSnapdomOpts?.embedFonts).toBe(true);
    expect(lastToBlobOpts?.type).toBe("jpeg");
    expect(lastToBlobOpts?.quality).toBe(0.95);
  });

  it("Best preset honours window.devicePixelRatio when > 2 (HiDPI)", async () => {
    (globalThis as { window?: unknown }).window = {
      isSecureContext: true,
      devicePixelRatio: 3,
    };
    await captureScreenshot({} as HTMLElement, BEST_JPEG, "test-conv");
    expect(lastSnapdomOpts?.scale).toBe(3);
  });

  it("Balanced preset → scale 1, embedFonts true (default render path)", async () => {
    await captureScreenshot(
      {} as HTMLElement,
      { quality: "balanced", format: "png", saveServer: true, copyClipboard: true },
      "test-conv",
    );
    expect(lastSnapdomOpts?.scale).toBe(1);
    expect(lastSnapdomOpts?.embedFonts).toBe(true);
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

    const result = await captureScreenshot({} as HTMLElement, FAST_PNG, "test-conv");

    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].url).toBe("/api/screenshots");
    expect(clipboardWriteCalls).toBe(1);
    expect(result.entry?.id).toBe("abc123");
    expect(result.clipboard).toBe("copied");
    expect(result.savedServer).toBe(true);
  });

  it("returns clipboard:'skipped' on insecure context (HTTP LAN URL) without throwing", async () => {
    (globalThis as { window?: unknown }).window = { isSecureContext: false };
    (globalThis as { navigator?: unknown }).navigator = {};
    (globalThis as { ClipboardItem?: unknown }).ClipboardItem = undefined;

    const result = await captureScreenshot({} as HTMLElement, FAST_PNG, "test-conv");

    expect(fetchCalls).toHaveLength(1);
    expect(result.entry?.id).toBe("abc123");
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

    const result = await captureScreenshot({} as HTMLElement, FAST_PNG, "test-conv");

    expect(fetchCalls).toHaveLength(1);
    expect(result.entry?.id).toBe("abc123");
    expect(result.clipboard).toBe("failed");
  });

  it("skips the server POST when saveServer:false (clipboard-only flow)", async () => {
    const result = await captureScreenshot(
      {} as HTMLElement,
      { ...FAST_PNG, saveServer: false },
      "test-conv",
    );

    expect(fetchCalls).toHaveLength(0);
    expect(result.entry).toBeNull();
    expect(result.savedServer).toBe(false);
    expect(result.clipboard).toBe("copied");
  });

  it("skips clipboard.write when copyClipboard:false even on secure context", async () => {
    let clipboardWriteCalls = 0;
    (globalThis as { navigator?: unknown }).navigator = {
      clipboard: { write: async () => { clipboardWriteCalls += 1; } },
    };

    const result = await captureScreenshot(
      {} as HTMLElement,
      { ...FAST_PNG, copyClipboard: false },
      "test-conv",
    );

    expect(clipboardWriteCalls).toBe(0);
    expect(result.clipboard).toBe("skipped");
    expect(result.entry?.id).toBe("abc123");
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
      await captureScreenshot({} as HTMLElement, FAST_PNG, "test-conv");
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toContain("/api/screenshots");
  });

  it("excludes elements carrying data-screenshot-hide via snapDOM's exclude selector", async () => {
    await captureScreenshot({} as HTMLElement, FAST_PNG, "test-conv");
    expect(lastSnapdomOpts?.exclude).toEqual(["[data-screenshot-hide]"]);
  });

});
