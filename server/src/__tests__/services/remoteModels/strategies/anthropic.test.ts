import { describe, it, expect, beforeEach, afterEach } from "bun:test";

import { RemoteModelSchema } from "@bonobo/shared-schemas";

import { AnthropicStrategy } from "../../../../services/remoteModels/strategies/anthropic.js";

// Local helper — queue mock Responses for sequential fetch() calls.
function mockFetchOnce(responses: Array<() => Response | Promise<Response>>) {
  const orig = globalThis.fetch;
  let i = 0;
  globalThis.fetch = (async (...args: unknown[]) => {
    const r = responses[i++];
    if (!r) throw new Error(`mockFetchOnce: unexpected fetch call: ${String(args[0])}`);
    return r();
  }) as typeof fetch;
  return () => {
    globalThis.fetch = orig;
  };
}

describe("AnthropicStrategy — catalog (static fallback)", () => {
  const strategy = new AnthropicStrategy();

  it("returns the static catalog snapshot with claude-opus-4-7 etc.", async () => {
    const result = await strategy.fetchCatalog(null);
    expect(result.upstream).toBe("static-fallback");
    const ids = result.models.map((m) => m.modelId);
    expect(ids).toContain("claude-opus-4-7");
    expect(ids).toContain("claude-sonnet-4-6");
    expect(ids).toContain("claude-haiku-4-5");
  });

  it("every returned model is RemoteModelSchema-valid", async () => {
    const result = await strategy.fetchCatalog(null);
    for (const m of result.models) {
      RemoteModelSchema.parse(m); // throws on mismatch
    }
  });

  it("preserves the deprecation chain from the catalog", async () => {
    const result = await strategy.fetchCatalog(null);
    const byId = new Map(result.models.map((m) => [m.modelId, m]));
    expect(byId.get("claude-3-5-sonnet-20241022")?.deprecated).toBe(true);
    expect(byId.get("claude-3-5-sonnet-20241022")?.replacedBy).toBe("claude-sonnet-4-6");
    expect(byId.get("claude-opus-4-7")?.deprecated).toBe(false);
  });

  it("normalizeId is identity", () => {
    expect(strategy.normalizeId("claude-opus-4-7")).toBe("claude-opus-4-7");
    expect(strategy.normalizeId("claude-3-5-haiku-20241022")).toBe(
      "claude-3-5-haiku-20241022",
    );
  });

  it("tags every model with capabilitySource:'static-override' and provider:'anthropic'", async () => {
    const result = await strategy.fetchCatalog(null);
    for (const m of result.models) {
      expect(m.providerId).toBe("anthropic");
      expect(m.capabilitySource).toBe("static-override");
      expect(m.enabled).toBe(false);
      expect(m.presetId).toBeNull();
    }
  });
});

describe("AnthropicStrategy — probeConnectivity", () => {
  const strategy = new AnthropicStrategy();
  let restoreFetch: () => void = () => {};

  afterEach(() => {
    restoreFetch();
  });

  it("returns ok:false with reason when no key is set", async () => {
    const result = await strategy.probeConnectivity("");
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("API key");
  });

  it("treats 404 (no listing endpoint) as ok:true — the key reached an authenticated surface", async () => {
    restoreFetch = mockFetchOnce([() => new Response("Not Found", { status: 404 })]);
    const result = await strategy.probeConnectivity("sk-ant-xxx");
    expect(result.ok).toBe(true);
  });

  it("treats 401 as invalid key", async () => {
    restoreFetch = mockFetchOnce([() => new Response("Unauthorized", { status: 401 })]);
    const result = await strategy.probeConnectivity("sk-ant-bad");
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("Invalid API key");
  });

  it("treats 403 as invalid key", async () => {
    restoreFetch = mockFetchOnce([() => new Response("Forbidden", { status: 403 })]);
    const result = await strategy.probeConnectivity("sk-ant-bad");
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("Invalid API key");
  });

  it("treats 529 (Anthropic overload) as unavailable", async () => {
    restoreFetch = mockFetchOnce([() => new Response("Overloaded", { status: 529 })]);
    const result = await strategy.probeConnectivity("sk-ant-xxx");
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("Anthropic unavailable");
  });

  it("treats 500 as unavailable", async () => {
    restoreFetch = mockFetchOnce([() => new Response("Server error", { status: 500 })]);
    const result = await strategy.probeConnectivity("sk-ant-xxx");
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("Anthropic unavailable");
  });

  it("treats network errors as unavailable with reason", async () => {
    restoreFetch = mockFetchOnce([
      () => {
        throw new Error("ENOTFOUND api.anthropic.com");
      },
    ]);
    const result = await strategy.probeConnectivity("sk-ant-xxx");
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("Connection failed");
  });
});
