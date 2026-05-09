/**
 * Deterministic unit tests for OpenAICompatStrategy.
 *
 * Mocks `globalThis.fetch` per test and asserts:
 *   - URL composition (catalog + quota endpoints)
 *   - Bearer header propagation
 *   - id normalization (hf: prefix strip)
 *   - capability inference (context_length, tags -> tier, etc)
 *   - error/empty paths (no key, 401, 5xx, network failure)
 *
 * Each suite restores the original fetch in afterEach. Runs as part of the
 * default `bun test` (no `.live.` infix).
 */
import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
} from "bun:test";
import { OpenAICompatStrategy } from "../../../../services/remoteModels/strategies/openaiCompat.js";

interface CapturedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
}

let originalFetch: typeof fetch;
let captured: CapturedRequest[] = [];

function installFetchSpy(
  responder: (req: CapturedRequest) => {
    status?: number;
    statusText?: string;
    body?: unknown;
    contentType?: string;
    throwError?: Error;
  },
): void {
  originalFetch = globalThis.fetch;
  globalThis.fetch = (async (
    url: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const urlStr = typeof url === "string" ? url : url.toString();
    const headers: Record<string, string> = {};
    const rawHeaders = (init?.headers ?? {}) as Record<string, string> | Headers;
    if (rawHeaders instanceof Headers) {
      rawHeaders.forEach((v, k) => {
        headers[k.toLowerCase()] = v;
      });
    } else {
      for (const [k, v] of Object.entries(rawHeaders)) {
        headers[k.toLowerCase()] = v as string;
      }
    }
    const req: CapturedRequest = {
      url: urlStr,
      method: init?.method ?? "GET",
      headers,
    };
    captured.push(req);
    const result = responder(req);
    if (result.throwError) throw result.throwError;
    const status = result.status ?? 200;
    const contentType = result.contentType ?? "application/json";
    const bodyText =
      result.body == null
        ? ""
        : typeof result.body === "string"
          ? result.body
          : JSON.stringify(result.body);
    return new Response(bodyText, {
      status,
      statusText: result.statusText,
      headers: { "content-type": contentType },
    });
  }) as typeof fetch;
}

function uninstallFetchSpy(): void {
  globalThis.fetch = originalFetch;
  captured = [];
}

const SYNTHETIC_CONFIG = {
  providerId: "synthetic" as const,
  baseUrl: "https://api.synthetic.new/openai/v1",
  quotaUrl: "https://api.synthetic.new/v2/quotas",
};

describe("OpenAICompatStrategy.normalizeId", () => {
  const strat = new OpenAICompatStrategy(SYNTHETIC_CONFIG);

  it("strips a leading hf: prefix", () => {
    expect(strat.normalizeId("hf:Qwen/Qwen3.5-397B-A17B")).toBe(
      "Qwen/Qwen3.5-397B-A17B",
    );
  });

  it("is case-insensitive on the prefix", () => {
    expect(strat.normalizeId("HF:meta-llama/Llama-4")).toBe(
      "meta-llama/Llama-4",
    );
    expect(strat.normalizeId("Hf:foo/bar")).toBe("foo/bar");
  });

  it("returns unchanged ids untouched", () => {
    expect(strat.normalizeId("Qwen/Qwen3")).toBe("Qwen/Qwen3");
    expect(strat.normalizeId("gpt-4o")).toBe("gpt-4o");
  });

  it("does not strip mid-string hf:", () => {
    expect(strat.normalizeId("foo/hf:bar")).toBe("foo/hf:bar");
  });

  it("passes through empty string", () => {
    expect(strat.normalizeId("")).toBe("");
  });
});

describe("OpenAICompatStrategy.inferCapabilities", () => {
  const strat = new OpenAICompatStrategy(SYNTHETIC_CONFIG);

  it("populates fields from metadata.context_length and tags", () => {
    const partial = strat.inferCapabilities({
      id: "hf:Qwen/Qwen3",
      object: "model",
      metadata: {
        context_length: 131072,
        max_tokens: 8192,
        tags: ["always-on", "chat"],
        pricing: { input: 0.0000005, output: 0.0000015 },
      },
    });
    expect(partial.contextLength).toBe(131072);
    expect(partial.maxOutputTokens).toBe(8192);
    expect(partial.tier).toBe("always-on");
    expect(partial.pricing).toBeTruthy();
    expect(partial.pricing?.inputPerMillion).toBeCloseTo(0.5, 6);
    expect(partial.pricing?.outputPerMillion).toBeCloseTo(1.5, 6);
  });

  it("classifies tier as on-demand when tags exist but lack always-on", () => {
    const partial = strat.inferCapabilities({
      id: "foo",
      metadata: { tags: ["chat", "tools"] },
    });
    expect(partial.tier).toBe("on-demand");
  });

  it("returns no tier when tags are absent", () => {
    const partial = strat.inferCapabilities({
      id: "foo",
      metadata: { context_length: 8192 },
    });
    expect(partial.tier).toBeUndefined();
  });

  it("accepts already-per-million pricing without rescaling", () => {
    const partial = strat.inferCapabilities({
      id: "foo",
      metadata: {
        pricing: { input_per_million: 3.5, output_per_million: 14 },
      },
    });
    expect(partial.pricing?.inputPerMillion).toBe(3.5);
    expect(partial.pricing?.outputPerMillion).toBe(14);
  });

  it("returns empty object for entries without metadata", () => {
    expect(strat.inferCapabilities({ id: "foo" })).toEqual({});
  });

  it("returns empty object for non-object input", () => {
    expect(strat.inferCapabilities(null)).toEqual({});
    expect(strat.inferCapabilities("string")).toEqual({});
  });
});

describe("OpenAICompatStrategy.fetchCatalog", () => {
  beforeEach(() => {
    captured = [];
  });
  afterEach(() => {
    uninstallFetchSpy();
  });

  it("returns empty catalog with warning when apiKey is null", async () => {
    const strat = new OpenAICompatStrategy(SYNTHETIC_CONFIG);
    installFetchSpy(() => ({ body: {} }));
    const result = await strat.fetchCatalog(null);
    expect(result.models).toEqual([]);
    expect(result.upstream).toBe("live");
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toMatch(/no api key/i);
    expect(captured).toHaveLength(0);
  });

  it("hits the catalog URL with Bearer auth and parses entries", async () => {
    const strat = new OpenAICompatStrategy(SYNTHETIC_CONFIG);
    installFetchSpy(() => ({
      body: {
        object: "list",
        data: [
          {
            id: "hf:Qwen/Qwen3.5-397B-A17B",
            object: "model",
            created: 1700000000,
            owned_by: "synthetic",
            metadata: {
              description: "Big Qwen.",
              context_length: 262144,
              max_tokens: 16384,
              tags: ["always-on"],
              pricing: { input_per_million: 1.5, output_per_million: 6 },
            },
          },
          {
            id: "openai/gpt-oss-120b",
            object: "model",
            created: 1700000000,
            owned_by: "synthetic",
            metadata: {
              context_length: 128000,
              tags: ["chat"],
            },
          },
        ],
      },
    }));

    const result = await strat.fetchCatalog("sk-test-key");

    expect(captured).toHaveLength(1);
    expect(captured[0].url).toBe(
      "https://api.synthetic.new/openai/v1/models",
    );
    expect(captured[0].headers.authorization).toBe("Bearer sk-test-key");
    expect(result.upstream).toBe("live");
    expect(result.models).toHaveLength(2);
    expect(result.warnings).toHaveLength(0);

    const [first, second] = result.models;
    expect(first.providerId).toBe("synthetic");
    expect(first.modelId).toBe("Qwen/Qwen3.5-397B-A17B");
    expect(first.displayLabel).toBe("Qwen/Qwen3.5-397B-A17B");
    expect(first.description).toBe("Big Qwen.");
    expect(first.capabilities.contextLength).toBe(262144);
    expect(first.capabilities.maxOutputTokens).toBe(16384);
    expect(first.capabilities.tier).toBe("always-on");
    expect(first.capabilities.pricing?.inputPerMillion).toBe(1.5);
    expect(first.capabilities.supportsTools).toBe(true);
    expect(first.capabilities.supportsVision).toBe(false);
    expect(first.capabilitySource).toBe("provider");
    expect(first.enabled).toBe(false);
    expect(first.presetId).toBeNull();
    expect(first.enabledAt).toBeNull();
    expect(first.firstSeenAt).toBe(first.lastSeenAt);

    expect(second.modelId).toBe("openai/gpt-oss-120b");
    expect(second.capabilities.tier).toBe("on-demand");
  });

  it("skips entries with missing/invalid id and emits a warning", async () => {
    const strat = new OpenAICompatStrategy(SYNTHETIC_CONFIG);
    installFetchSpy(() => ({
      body: {
        object: "list",
        data: [
          { id: "", metadata: {} },
          { id: "valid-model" },
        ],
      },
    }));
    const result = await strat.fetchCatalog("sk");
    expect(result.models).toHaveLength(1);
    expect(result.models[0].modelId).toBe("valid-model");
    expect(result.warnings).toHaveLength(1);
  });

  it("returns empty + warning on HTTP 500", async () => {
    const strat = new OpenAICompatStrategy(SYNTHETIC_CONFIG);
    installFetchSpy(() => ({
      status: 500,
      statusText: "Internal Server Error",
      body: { error: "boom" },
    }));
    const result = await strat.fetchCatalog("sk");
    expect(result.models).toEqual([]);
    expect(result.warnings[0]).toMatch(/500/);
  });

  it("returns empty + warning on network failure", async () => {
    const strat = new OpenAICompatStrategy(SYNTHETIC_CONFIG);
    installFetchSpy(() => ({ throwError: new Error("ENOTFOUND") }));
    const result = await strat.fetchCatalog("sk");
    expect(result.models).toEqual([]);
    expect(result.warnings[0]).toMatch(/ENOTFOUND/);
  });

  it("respects a custom catalogUrl override", async () => {
    const strat = new OpenAICompatStrategy({
      ...SYNTHETIC_CONFIG,
      catalogUrl: "https://example.test/custom/catalog",
    });
    installFetchSpy(() => ({ body: { object: "list", data: [] } }));
    await strat.fetchCatalog("sk");
    expect(captured[0].url).toBe("https://example.test/custom/catalog");
  });
});

describe("OpenAICompatStrategy.fetchModelDetail", () => {
  it("always returns null", async () => {
    const strat = new OpenAICompatStrategy(SYNTHETIC_CONFIG);
    expect(await strat.fetchModelDetail("sk", "any/model")).toBeNull();
    expect(await strat.fetchModelDetail(null, "any/model")).toBeNull();
  });
});

describe("OpenAICompatStrategy.probeConnectivity", () => {
  beforeEach(() => {
    captured = [];
  });
  afterEach(() => {
    uninstallFetchSpy();
  });

  it("hits the configured quotaUrl on success and parses quota", async () => {
    const strat = new OpenAICompatStrategy(SYNTHETIC_CONFIG);
    installFetchSpy(() => ({
      body: {
        limit: 1000,
        requests: 42,
        renewsAt: "2026-05-01T00:00:00Z",
      },
    }));
    const result = await strat.probeConnectivity("sk-good");
    expect(captured).toHaveLength(1);
    expect(captured[0].url).toBe("https://api.synthetic.new/v2/quotas");
    expect(captured[0].headers.authorization).toBe("Bearer sk-good");
    expect(result.ok).toBe(true);
    expect(result.quota?.limit).toBe(1000);
    expect(result.quota?.used).toBe(42);
    expect(result.quota?.renewsAt).toBe("2026-05-01T00:00:00Z");
    expect(result.quota?.raw).toBeTruthy();
  });

  it("returns ok:false with 'Invalid API key' on 401", async () => {
    const strat = new OpenAICompatStrategy(SYNTHETIC_CONFIG);
    installFetchSpy(() => ({ status: 401, body: { error: "unauthorized" } }));
    const result = await strat.probeConnectivity("sk-bad");
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("Invalid API key");
  });

  it("returns ok:false with 'Invalid API key' on 403", async () => {
    const strat = new OpenAICompatStrategy(SYNTHETIC_CONFIG);
    installFetchSpy(() => ({ status: 403, body: { error: "forbidden" } }));
    const result = await strat.probeConnectivity("sk-bad");
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("Invalid API key");
  });

  it("returns ok:false 'Upstream unavailable' on 5xx", async () => {
    const strat = new OpenAICompatStrategy(SYNTHETIC_CONFIG);
    installFetchSpy(() => ({ status: 503, body: { error: "down" } }));
    const result = await strat.probeConnectivity("sk");
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("Upstream unavailable");
  });

  it("returns ok:false 'Connection failed' on network error", async () => {
    const strat = new OpenAICompatStrategy(SYNTHETIC_CONFIG);
    installFetchSpy(() => ({ throwError: new Error("ECONNRESET") }));
    const result = await strat.probeConnectivity("sk");
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("Connection failed");
  });

  it("never throws — even on garbage JSON it returns ok:true with no quota", async () => {
    const strat = new OpenAICompatStrategy(SYNTHETIC_CONFIG);
    installFetchSpy(() => ({
      body: "not json at all",
      contentType: "text/plain",
    }));
    const result = await strat.probeConnectivity("sk");
    expect(result.ok).toBe(true);
    expect(result.quota).toBeUndefined();
  });

  it("falls back to catalog probe when quotaUrl is unset", async () => {
    const strat = new OpenAICompatStrategy({
      providerId: "synthetic",
      baseUrl: "https://api.synthetic.new/openai/v1",
    });
    installFetchSpy(() => ({ body: { object: "list", data: [] } }));
    const result = await strat.probeConnectivity("sk");
    expect(captured).toHaveLength(1);
    expect(captured[0].url).toBe(
      "https://api.synthetic.new/openai/v1/models",
    );
    expect(result.ok).toBe(true);
  });
});
