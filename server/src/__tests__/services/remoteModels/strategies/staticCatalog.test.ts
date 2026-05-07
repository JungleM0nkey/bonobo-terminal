import { describe, it, expect } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { RemoteModelSchema } from "@bonobo/shared-schemas";

import { StaticCatalogStrategy } from "../../../../services/remoteModels/strategies/staticCatalog.js";

const MINIMAX_CATALOG_PATH = resolve(
  import.meta.dir,
  "../../../../../data/static-catalogs/minimax.json",
);

describe("StaticCatalogStrategy — minimax.json (real file)", () => {
  const strategy = new StaticCatalogStrategy({
    providerId: "minimax",
    catalogPath: MINIMAX_CATALOG_PATH,
  });

  it("loads exactly 8 models from the shipped MiniMax catalog", async () => {
    const result = await strategy.fetchCatalog(null);
    expect(result.models).toHaveLength(8);
  });

  it("every model is RemoteModelSchema-valid", async () => {
    const result = await strategy.fetchCatalog(null);
    for (const m of result.models) {
      // throws if invalid
      RemoteModelSchema.parse(m);
    }
  });

  it("tags result as static-fallback with at least one warning", async () => {
    const result = await strategy.fetchCatalog(null);
    expect(result.upstream).toBe("static-fallback");
    expect(result.warnings.length).toBeGreaterThanOrEqual(1);
    expect(result.warnings[0]).toContain("static catalog");
  });

  it("seeds runtime defaults for fields absent from the JSON file", async () => {
    const result = await strategy.fetchCatalog(null);
    for (const m of result.models) {
      expect(m.providerId).toBe("minimax");
      expect(m.enabled).toBe(false);
      expect(m.presetId).toBeNull();
      expect(m.enabledAt).toBeNull();
      expect(m.capabilitySource).toBe("static-override");
      expect(m.capabilities.pricing).toBeNull();
      expect(m.firstSeenAt).toBe(m.lastSeenAt);
      expect(m.firstSeenAt).toBeGreaterThan(0);
    }
  });

  it("preserves the deprecation chain from the catalog", async () => {
    const result = await strategy.fetchCatalog(null);
    const byId = new Map(result.models.map((m) => [m.modelId, m]));
    expect(byId.get("MiniMax-M2.7")?.deprecated).toBe(false);
    expect(byId.get("MiniMax-M2")?.deprecated).toBe(true);
    expect(byId.get("MiniMax-M2.5")?.replacedBy).toBe("MiniMax-M2.7");
  });

  it("normalizeId is identity", () => {
    expect(strategy.normalizeId("MiniMax-M2.7")).toBe("MiniMax-M2.7");
    expect(strategy.normalizeId("anything-else")).toBe("anything-else");
  });

  it("probeConnectivity returns ok:false without an API key when no probe is configured", async () => {
    const probe = await strategy.probeConnectivity("");
    expect(probe.ok).toBe(false);
    expect(probe.reason).toContain("API key");
  });

  it("probeConnectivity returns ok:true with an API key when no probe is configured", async () => {
    const probe = await strategy.probeConnectivity("sk-fake");
    expect(probe.ok).toBe(true);
  });

  it("inferCapabilities projects fields out of a static entry", () => {
    const caps = strategy.inferCapabilities({
      modelId: "x",
      displayLabel: "x",
      description: null,
      contextLength: 200000,
      maxOutputTokens: 8192,
      supportsVision: false,
      supportsTools: true,
      supportsThinking: false,
      deprecated: false,
      replacedBy: null,
      tier: "paid",
    });
    expect(caps.contextLength).toBe(200000);
    expect(caps.supportsTools).toBe(true);
    expect(caps.tier).toBe("paid");
  });
});

describe("StaticCatalogStrategy — construction errors", () => {
  it("throws when the catalog file does not exist", () => {
    expect(
      () =>
        new StaticCatalogStrategy({
          providerId: "minimax",
          catalogPath: "/nonexistent/path/to/catalog.json",
        }),
    ).toThrow(/failed to read/);
  });

  it("throws on invalid JSON", () => {
    const dir = mkdtempSync(join(tmpdir(), "static-catalog-test-"));
    const path = join(dir, "broken.json");
    writeFileSync(path, "{ this is : not json", "utf8");
    expect(
      () =>
        new StaticCatalogStrategy({
          providerId: "minimax",
          catalogPath: path,
        }),
    ).toThrow(/invalid JSON/);
  });

  it("throws when a required field is missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "static-catalog-test-"));
    const path = join(dir, "missing-field.json");
    const bad = {
      lastVerified: "2026-04-27",
      providerId: "minimax",
      models: [
        {
          modelId: "x",
          displayLabel: "x",
          description: null,
          // contextLength missing
          maxOutputTokens: 8192,
          supportsVision: false,
          supportsTools: true,
          supportsThinking: false,
          deprecated: false,
          replacedBy: null,
          tier: "paid",
        },
      ],
    };
    writeFileSync(path, JSON.stringify(bad), "utf8");
    expect(
      () =>
        new StaticCatalogStrategy({
          providerId: "minimax",
          catalogPath: path,
        }),
    ).toThrow(/schema mismatch/);
  });

  it("throws when the file's providerId disagrees with the strategy's", () => {
    const dir = mkdtempSync(join(tmpdir(), "static-catalog-test-"));
    const path = join(dir, "wrong-provider.json");
    const bad = {
      lastVerified: "2026-04-27",
      providerId: "synthetic",
      models: [
        {
          modelId: "x",
          displayLabel: "x",
          description: null,
          contextLength: 1000,
          maxOutputTokens: 100,
          supportsVision: false,
          supportsTools: false,
          supportsThinking: false,
          deprecated: false,
          replacedBy: null,
          tier: "paid",
        },
      ],
    };
    writeFileSync(path, JSON.stringify(bad), "utf8");
    expect(
      () =>
        new StaticCatalogStrategy({
          providerId: "minimax",
          catalogPath: path,
        }),
    ).toThrow(/declares providerId/);
  });
});
