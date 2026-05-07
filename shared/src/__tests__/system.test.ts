/**
 * Round-trip tests for system endpoint schemas.
 */

import { describe, expect, test } from "bun:test";
import {
  ResourceStatsSchema,
  ServiceHealthSchema,
  ScreenshotEntrySchema,
  ScreenshotListSchema,
  DeleteAllScreenshotsSchema,
  VpnProxyConfigSchema,
  DownloadEntrySchema,
  DownloadListSchema,
} from "../system.js";

describe("ResourceStatsSchema", () => {
  test("accepts full object", () => {
    const fixture = {
      usedMB: 4096,
      totalMB: 8192,
      ramUsedMB: 2048,
      ramTotalMB: 16384,
      modelVramMB: 3900,
      modelRamMB: 512,
    };
    expect(() => ResourceStatsSchema.parse(fixture)).not.toThrow();
  });

  test("accepts all-null (no GPU, no llama process)", () => {
    const fixture = {
      usedMB: null,
      totalMB: null,
      ramUsedMB: null,
      ramTotalMB: null,
      modelVramMB: null,
      modelRamMB: null,
    };
    expect(() => ResourceStatsSchema.parse(fixture)).not.toThrow();
  });

  test("rejects missing usedMB", () => {
    const result = ResourceStatsSchema.safeParse({ totalMB: 8192, ramUsedMB: null, ramTotalMB: null, modelVramMB: null, modelRamMB: null });
    expect(result.success).toBe(false);
  });
});

describe("ServiceHealthSchema", () => {
  test("accepts valid object", () => {
    const result = ServiceHealthSchema.parse({ embedding: true, summarizer: false });
    expect(result.embedding).toBe(true);
    expect(result.summarizer).toBe(false);
  });

  test("rejects missing summarizer", () => {
    const result = ServiceHealthSchema.safeParse({ embedding: true });
    expect(result.success).toBe(false);
  });
});

describe("ScreenshotEntrySchema", () => {
  const fixture = {
    id: "abc123",
    filename: "screenshot-2026-04-26.png",
    path: "/home/user/Screenshots/abc123.png",
    size: 204800,
    createdAt: 1745600000000,
  };

  test("accepts valid entry", () => {
    expect(() => ScreenshotEntrySchema.parse(fixture)).not.toThrow();
  });

  test("list schema accepts array", () => {
    expect(() => ScreenshotListSchema.parse([fixture, fixture])).not.toThrow();
    expect(() => ScreenshotListSchema.parse([])).not.toThrow();
  });

  test("rejects missing createdAt", () => {
    const { createdAt: _, ...rest } = fixture;
    const result = ScreenshotEntrySchema.safeParse(rest);
    expect(result.success).toBe(false);
  });
});

describe("DeleteAllScreenshotsSchema", () => {
  test("accepts { deleted: 5 }", () => {
    const result = DeleteAllScreenshotsSchema.parse({ deleted: 5 });
    expect(result.deleted).toBe(5);
  });

  test("rejects missing deleted", () => {
    const result = DeleteAllScreenshotsSchema.safeParse({});
    expect(result.success).toBe(false);
  });
});

describe("VpnProxyConfigSchema", () => {
  test("accepts with regions", () => {
    const fixture = {
      proxyUrl: "https://vps.apehost.net:443",
      regions: [
        { id: "us", label: "US (Phoenix)", url: "http://127.0.0.1:18080" },
      ],
    };
    const result = VpnProxyConfigSchema.parse(fixture);
    expect(result.proxyUrl).toBe("https://vps.apehost.net:443");
    expect(result.regions).toHaveLength(1);
  });

  test("accepts null proxyUrl", () => {
    const result = VpnProxyConfigSchema.parse({ proxyUrl: null, regions: [] });
    expect(result.proxyUrl).toBeNull();
  });

  test("rejects missing regions", () => {
    expect(VpnProxyConfigSchema.safeParse({ proxyUrl: null }).success).toBe(false);
  });
});

describe("DownloadEntrySchema / DownloadListSchema", () => {
  const fixture = {
    id: "dl_abc",
    url: "https://example.com/model.gguf",
    filename: "model.gguf",
    destPath: "/home/user/Downloads/model.gguf",
    status: "downloading" as const,
    downloaded: 104857600,
    total: 1073741824,
    speed: 5242880,
    percent: 9.76,
  };

  test("accepts valid entry", () => {
    expect(() => DownloadEntrySchema.parse(fixture)).not.toThrow();
  });

  test("accepts entry without destPath and error", () => {
    const { destPath: _, ...rest } = fixture;
    expect(() => DownloadEntrySchema.parse(rest)).not.toThrow();
  });

  test("accepts queued / complete / error status values", () => {
    for (const status of ["queued", "paused", "complete", "error"] as const) {
      expect(() => DownloadEntrySchema.parse({ ...fixture, status })).not.toThrow();
    }
  });

  test("rejects unknown status", () => {
    expect(DownloadEntrySchema.safeParse({ ...fixture, status: "unknown" }).success).toBe(false);
  });

  test("list schema accepts array", () => {
    expect(() => DownloadListSchema.parse([fixture])).not.toThrow();
    expect(() => DownloadListSchema.parse([])).not.toThrow();
  });
});
