import { describe, it, expect, beforeEach } from "bun:test";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  __setDbPathForTest,
  upsertProvider,
  listProviders,
  getProvider,
  setProviderFetchState,
  upsertModel,
  listModelsByProvider,
  listEnabledModels,
  getModel,
  setModelEnabled,
  setModelDeprecated,
  pruneStaleModels,
} from "../../../services/stores/remoteModelsStore.js";
import { getModelPortalDb } from "../../../services/stores/modelPortalStore.js";
import type {
  RemoteProvider,
  RemoteModel,
  ProviderId,
} from "@bonobo/shared-schemas";

// ──────────────────────────────────────────────────────────────────
// Fixtures
// ──────────────────────────────────────────────────────────────────

function providerFixture(overrides: Partial<RemoteProvider> = {}): RemoteProvider {
  return {
    providerId: "synthetic" as ProviderId,
    displayName: "Synthetic",
    baseUrl: "https://api.synthetic.new/v1",
    catalogUrl: "https://api.synthetic.new/v1/models",
    docsUrl: "https://docs.synthetic.new",
    apiKeyEnv: "SYNTHETIC_API_KEY",
    strategy: "openaiCompat",
    lastFetchedAt: null,
    lastFetchError: null,
    keySet: false,
    ...overrides,
  };
}

function modelFixture(overrides: Partial<RemoteModel> = {}): RemoteModel {
  return {
    providerId: "synthetic" as ProviderId,
    modelId: "Qwen/Qwen3-8B",
    displayLabel: "Qwen3 8B",
    description: "A solid mid-tier general-purpose model.",
    capabilities: {
      contextLength: 32768,
      maxOutputTokens: 4096,
      supportsVision: false,
      supportsTools: true,
      supportsThinking: false,
      pricing: { inputPerMillion: 0.5, outputPerMillion: 1.5 },
      tier: "on-demand",
    },
    capabilitySource: "provider",
    deprecated: false,
    replacedBy: null,
    enabled: false,
    presetId: null,
    firstSeenAt: 1_700_000_000_000,
    lastSeenAt: 1_700_000_000_000,
    enabledAt: null,
    ...overrides,
  };
}

beforeEach(() => {
  // Mirror modelPortalStore.test.ts — `__setDbPathForTest` resets the
  // shared singleton, so per-test isolation needs nothing else. Each
  // tmp dir leaks a file at /tmp/rms-*; harmless for short-lived tests
  // and matches the existing pattern.
  const dir = mkdtempSync(join(tmpdir(), "rms-"));
  __setDbPathForTest(join(dir, "test.db"));
});

// ──────────────────────────────────────────────────────────────────
// Providers
// ──────────────────────────────────────────────────────────────────

describe("remoteModelsStore — providers", () => {
  it("upsertProvider then listProviders round-trips (without keySet)", () => {
    upsertProvider(providerFixture());
    const list = listProviders();
    expect(list).toHaveLength(1);
    expect(list[0].providerId).toBe("synthetic");
    expect(list[0].apiKeyEnv).toBe("SYNTHETIC_API_KEY");
    // keySet is intentionally not persisted (derived from env at read time).
    expect("keySet" in list[0]).toBe(false);
  });

  it("listProviders is ordered by provider_id", () => {
    upsertProvider(
      providerFixture({ providerId: "minimax" as ProviderId, displayName: "MiniMax" }),
    );
    upsertProvider(
      providerFixture({ providerId: "deepinfra" as ProviderId, displayName: "DeepInfra" }),
    );
    upsertProvider(providerFixture()); // synthetic
    const ids = listProviders().map((p) => p.providerId);
    expect(ids).toEqual(["deepinfra", "minimax", "synthetic"]);
  });

  it("upsertProvider replaces on conflict", () => {
    upsertProvider(providerFixture({ displayName: "Old" }));
    upsertProvider(providerFixture({ displayName: "New" }));
    const p = getProvider("synthetic" as ProviderId);
    expect(p?.displayName).toBe("New");
  });

  it("getProvider returns null for unknown id", () => {
    expect(getProvider("synthetic" as ProviderId)).toBeNull();
  });

  it("setProviderFetchState updates lastFetchedAt + lastFetchError", () => {
    upsertProvider(providerFixture());
    setProviderFetchState("synthetic" as ProviderId, 9_000, null);
    let p = getProvider("synthetic" as ProviderId)!;
    expect(p.lastFetchedAt).toBe(9_000);
    expect(p.lastFetchError).toBeNull();

    setProviderFetchState("synthetic" as ProviderId, null, "401 Unauthorized");
    p = getProvider("synthetic" as ProviderId)!;
    expect(p.lastFetchedAt).toBeNull();
    expect(p.lastFetchError).toBe("401 Unauthorized");
  });
});

// ──────────────────────────────────────────────────────────────────
// Models — round-trip + ordering
// ──────────────────────────────────────────────────────────────────

describe("remoteModelsStore — models round-trip", () => {
  beforeEach(() => {
    upsertProvider(providerFixture());
  });

  it("upsertModel then listModelsByProvider round-trips capabilities", () => {
    upsertModel(modelFixture());
    const list = listModelsByProvider("synthetic" as ProviderId);
    expect(list).toHaveLength(1);
    const m = list[0];
    expect(m.modelId).toBe("Qwen/Qwen3-8B");
    expect(m.capabilities.contextLength).toBe(32768);
    expect(m.capabilities.supportsTools).toBe(true);
    expect(m.capabilities.supportsVision).toBe(false);
    expect(m.capabilities.pricing).toEqual({
      inputPerMillion: 0.5,
      outputPerMillion: 1.5,
    });
    expect(m.capabilities.tier).toBe("on-demand");
    expect(m.capabilitySource).toBe("provider");
  });

  it("null pricing round-trips as null (not { in: null, out: null })", () => {
    upsertModel(
      modelFixture({
        modelId: "free/model",
        capabilities: {
          ...modelFixture().capabilities,
          pricing: null,
        },
      }),
    );
    const m = getModel("synthetic" as ProviderId, "free/model")!;
    expect(m.capabilities.pricing).toBeNull();
  });

  it("listModelsByProvider orders by display_label", () => {
    upsertModel(modelFixture({ modelId: "z/zebra", displayLabel: "Zebra" }));
    upsertModel(modelFixture({ modelId: "a/aardvark", displayLabel: "Aardvark" }));
    upsertModel(modelFixture({ modelId: "m/middle", displayLabel: "Middle" }));
    const labels = listModelsByProvider("synthetic" as ProviderId).map(
      (m) => m.displayLabel,
    );
    expect(labels).toEqual(["Aardvark", "Middle", "Zebra"]);
  });

  it("getModel returns null for unknown id", () => {
    expect(getModel("synthetic" as ProviderId, "nope/none")).toBeNull();
  });
});

// ──────────────────────────────────────────────────────────────────
// Models — ON CONFLICT preserves user-owned fields
// ──────────────────────────────────────────────────────────────────

describe("remoteModelsStore — ON CONFLICT preservation", () => {
  beforeEach(() => {
    upsertProvider(providerFixture());
  });

  it("preserves enabled, preset_id, enabled_at, first_seen_at on re-upsert", () => {
    // First catalog observation
    upsertModel(
      modelFixture({
        firstSeenAt: 1_000,
        lastSeenAt: 1_000,
      }),
    );
    // User enables it
    setModelEnabled(
      "synthetic" as ProviderId,
      "Qwen/Qwen3-8B",
      true,
      "remote-synthetic-qwen3-8b",
      2_000,
    );

    // A fresh catalog refresh tries to set enabled=false, preset_id=null,
    // enabled_at=null and a different first_seen_at — the ON CONFLICT
    // clause must NOT touch any of these.
    upsertModel(
      modelFixture({
        displayLabel: "Qwen3 8B (Updated)",
        firstSeenAt: 9_999_999, // would-be overwrite
        lastSeenAt: 5_000,
        enabled: false,
        presetId: null,
        enabledAt: null,
      }),
    );

    const m = getModel("synthetic" as ProviderId, "Qwen/Qwen3-8B")!;
    expect(m.enabled).toBe(true);
    expect(m.presetId).toBe("remote-synthetic-qwen3-8b");
    expect(m.enabledAt).toBe(2_000);
    expect(m.firstSeenAt).toBe(1_000); // preserved
    expect(m.lastSeenAt).toBe(5_000);  // bumped
    expect(m.displayLabel).toBe("Qwen3 8B (Updated)"); // refreshable
  });

  it("setModelDeprecated flips deprecated + replacedBy", () => {
    upsertModel(modelFixture());
    setModelDeprecated(
      "synthetic" as ProviderId,
      "Qwen/Qwen3-8B",
      true,
      "Qwen/Qwen3.5-8B",
    );
    const m = getModel("synthetic" as ProviderId, "Qwen/Qwen3-8B")!;
    expect(m.deprecated).toBe(true);
    expect(m.replacedBy).toBe("Qwen/Qwen3.5-8B");
  });
});

// ──────────────────────────────────────────────────────────────────
// listEnabledModels
// ──────────────────────────────────────────────────────────────────

describe("remoteModelsStore — listEnabledModels", () => {
  beforeEach(() => {
    upsertProvider(providerFixture());
    upsertProvider(
      providerFixture({
        providerId: "deepinfra" as ProviderId,
        displayName: "DeepInfra",
      }),
    );
  });

  it("returns only enabled rows across providers, ordered by enabledAt DESC", () => {
    upsertModel(modelFixture({ modelId: "a/one" }));
    upsertModel(modelFixture({ modelId: "a/two" }));
    upsertModel(
      modelFixture({
        providerId: "deepinfra" as ProviderId,
        modelId: "b/three",
      }),
    );

    setModelEnabled("synthetic" as ProviderId, "a/one", true, "p1", 1_000);
    setModelEnabled(
      "deepinfra" as ProviderId,
      "b/three",
      true,
      "p3",
      3_000,
    );
    setModelEnabled("synthetic" as ProviderId, "a/two", true, "p2", 2_000);

    const list = listEnabledModels();
    expect(list).toHaveLength(3);
    expect(list.map((m) => m.modelId)).toEqual([
      "b/three", // enabledAt 3000
      "a/two",   // enabledAt 2000
      "a/one",   // enabledAt 1000
    ]);
  });

  it("excludes disabled rows", () => {
    upsertModel(modelFixture({ modelId: "a/one" }));
    setModelEnabled("synthetic" as ProviderId, "a/one", true, "p1", 1_000);
    setModelEnabled("synthetic" as ProviderId, "a/one", false, null, null);
    expect(listEnabledModels()).toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// pruneStaleModels
// ──────────────────────────────────────────────────────────────────

describe("remoteModelsStore — pruneStaleModels", () => {
  beforeEach(() => {
    upsertProvider(providerFixture());
  });

  it("deletes only stale + disabled rows", () => {
    // Disabled, stale → should be pruned.
    upsertModel(
      modelFixture({ modelId: "stale/disabled", lastSeenAt: 1_000 }),
    );
    // Disabled, fresh → keep.
    upsertModel(
      modelFixture({ modelId: "fresh/disabled", lastSeenAt: 5_000 }),
    );
    // Enabled, stale → keep (user opted in; sunset surfaces in UI).
    upsertModel(
      modelFixture({ modelId: "stale/enabled", lastSeenAt: 1_000 }),
    );
    setModelEnabled(
      "synthetic" as ProviderId,
      "stale/enabled",
      true,
      "p-stale",
      500,
    );

    const result = pruneStaleModels("synthetic" as ProviderId, 4_000);
    expect(result.pruned).toBe(1);

    const remaining = listModelsByProvider("synthetic" as ProviderId).map(
      (m) => m.modelId,
    );
    expect(remaining.sort()).toEqual(["fresh/disabled", "stale/enabled"]);
  });

  it("returns 0 when nothing matches", () => {
    upsertModel(modelFixture({ lastSeenAt: 5_000 }));
    const result = pruneStaleModels("synthetic" as ProviderId, 4_000);
    expect(result.pruned).toBe(0);
  });

  it("scopes deletes to the given provider", () => {
    upsertProvider(
      providerFixture({
        providerId: "deepinfra" as ProviderId,
        displayName: "DeepInfra",
      }),
    );
    upsertModel(
      modelFixture({ modelId: "a/old", lastSeenAt: 1_000 }),
    );
    upsertModel(
      modelFixture({
        providerId: "deepinfra" as ProviderId,
        modelId: "b/old",
        lastSeenAt: 1_000,
      }),
    );

    const result = pruneStaleModels("synthetic" as ProviderId, 4_000);
    expect(result.pruned).toBe(1);
    expect(getModel("deepinfra" as ProviderId, "b/old")).not.toBeNull();
  });
});

// ──────────────────────────────────────────────────────────────────
// Foreign-key cascade
// ──────────────────────────────────────────────────────────────────

describe("remoteModelsStore — cascade delete", () => {
  it("deleting a provider deletes all its models (FK ON DELETE CASCADE)", () => {
    upsertProvider(providerFixture());
    upsertProvider(
      providerFixture({
        providerId: "deepinfra" as ProviderId,
        displayName: "DeepInfra",
      }),
    );
    upsertModel(modelFixture({ modelId: "a/keep" }));
    upsertModel(
      modelFixture({
        providerId: "deepinfra" as ProviderId,
        modelId: "b/dropme",
      }),
    );

    // No public CRUD to delete a provider — exercise the cascade by
    // running a raw DELETE through the shared db. Phase 0 has no use case
    // for a delete-provider helper.
    getModelPortalDb().run(
      "DELETE FROM remote_providers WHERE provider_id = ?",
      ["deepinfra"],
    );

    expect(getModel("deepinfra" as ProviderId, "b/dropme")).toBeNull();
    expect(getModel("synthetic" as ProviderId, "a/keep")).not.toBeNull();
  });
});
