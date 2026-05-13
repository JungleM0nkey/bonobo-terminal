/**
 * DeepInfra strategy — deterministic unit tests.
 *
 * Mocks `globalThis.fetch` and asserts:
 *   - chat-completion eligibility filter (type === "text-generation")
 *   - cents-per-token → USD-per-million conversion
 *   - deprecated / replaced_by passthrough
 *   - schemas-array tools detection in fetchModelDetail
 *   - probeConnectivity status mapping
 */

import { afterEach, describe, expect, it } from "bun:test";
import { DeepInfraStrategy } from "../../../../services/remoteModels/strategies/deepinfra.js";

type FetchFn = (
  input: Parameters<typeof globalThis.fetch>[0],
  init?: Parameters<typeof globalThis.fetch>[1],
) => Promise<Response>;

interface FetchCall {
  url: string;
  init: RequestInit | undefined;
}

interface MockResponseInit {
  status?: number;
  body?: unknown;
  throwError?: Error;
  bodyText?: string;
}

function mockFetchOnce(responses: MockResponseInit[]): {
  calls: FetchCall[];
  restore: () => void;
} {
  const calls: FetchCall[] = [];
  const original = globalThis.fetch;
  let idx = 0;
  const fake: FetchFn = async (input, init) => {
    const url = typeof input === "string" ? input : (input as URL).toString();
    calls.push({ url, init });
    const r = responses[idx++] ?? responses[responses.length - 1];
    if (!r) throw new Error("no mock response queued");
    if (r.throwError) throw r.throwError;
    const body =
      r.bodyText !== undefined ? r.bodyText : JSON.stringify(r.body ?? null);
    return new Response(body, {
      status: r.status ?? 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  globalThis.fetch = fake as unknown as typeof globalThis.fetch;
  return {
    calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

describe("DeepInfraStrategy.fetchCatalog", () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    if (restore) {
      restore();
      restore = null;
    }
  });

  it("filters out non text-generation models", async () => {
    const ctrl = mockFetchOnce([
      {
        status: 200,
        body: [
          {
            model_name: "meta-llama/Meta-Llama-3.1-8B-Instruct",
            type: "text-generation",
            description: "Llama text model",
            tags: ["chat"],
            max_tokens: 8192,
            deprecated: 0,
            replaced_by: null,
            pricing: {
              type: "tokens",
              cents_per_input_token: 0.00001,
              cents_per_output_token: 0.00003,
            },
          },
          {
            model_name: "stabilityai/sdxl",
            type: "text-to-image",
            description: "Image model",
            tags: [],
            max_tokens: null,
            deprecated: 0,
            replaced_by: null,
            pricing: null,
          },
        ],
      },
    ]);
    restore = ctrl.restore;

    const strategy = new DeepInfraStrategy();
    const result = await strategy.fetchCatalog("test-key");

    expect(result.upstream).toBe("live");
    expect(result.warnings).toEqual([]);
    expect(result.models.length).toBe(1);
    expect(result.models[0]!.modelId).toBe(
      "meta-llama/Meta-Llama-3.1-8B-Instruct",
    );
    expect(result.models[0]!.providerId).toBe("deepinfra");
    expect(result.models[0]!.capabilitySource).toBe("provider");
    expect(result.models[0]!.capabilities.contextLength).toBe(8192);
    expect(ctrl.calls[0]!.url).toBe("https://api.deepinfra.com/models/list");
    const headers = ctrl.calls[0]!.init?.headers as
      | Record<string, string>
      | undefined;
    expect(headers?.Authorization).toBe("Bearer test-key");
  });

  it("converts cents-per-token to USD per million", async () => {
    const ctrl = mockFetchOnce([
      {
        status: 200,
        body: [
          {
            model_name: "vendor/cheap-model",
            type: "text-generation",
            tags: [],
            max_tokens: 4096,
            deprecated: 0,
            replaced_by: null,
            pricing: {
              type: "tokens",
              cents_per_input_token: 0.00001,
              cents_per_output_token: 0.00002,
            },
          },
        ],
      },
    ]);
    restore = ctrl.restore;

    const strategy = new DeepInfraStrategy();
    const result = await strategy.fetchCatalog(null);
    const pricing = result.models[0]!.capabilities.pricing;
    expect(pricing).not.toBeNull();
    expect(pricing!.inputPerMillion).toBeCloseTo(0.1, 6);
    expect(pricing!.outputPerMillion).toBeCloseTo(0.2, 6);
  });

  it("maps deprecated:1 to true and passes replaced_by through", async () => {
    const ctrl = mockFetchOnce([
      {
        status: 200,
        body: [
          {
            model_name: "owner/old",
            type: "text-generation",
            tags: [],
            max_tokens: 2048,
            deprecated: 1,
            replaced_by: "owner/newer",
            pricing: null,
          },
        ],
      },
    ]);
    restore = ctrl.restore;

    const strategy = new DeepInfraStrategy();
    const result = await strategy.fetchCatalog(null);
    expect(result.models.length).toBe(1);
    expect(result.models[0]!.deprecated).toBe(true);
    expect(result.models[0]!.replacedBy).toBe("owner/newer");
  });

  it("does not throw on non-200 — returns empty catalog with warning", async () => {
    const ctrl = mockFetchOnce([{ status: 503, bodyText: "" }]);
    restore = ctrl.restore;

    const strategy = new DeepInfraStrategy();
    const result = await strategy.fetchCatalog(null);
    expect(result.models).toEqual([]);
    expect(result.upstream).toBe("live");
    expect(result.warnings.length).toBe(1);
    expect(result.warnings[0]).toContain("503");
  });

  it("omits Authorization header when apiKey is null", async () => {
    const ctrl = mockFetchOnce([{ status: 200, body: [] }]);
    restore = ctrl.restore;

    const strategy = new DeepInfraStrategy();
    await strategy.fetchCatalog(null);
    const headers = ctrl.calls[0]!.init?.headers as
      | Record<string, string>
      | undefined;
    expect(headers?.Authorization).toBeUndefined();
  });
});

describe("DeepInfraStrategy.fetchModelDetail", () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    if (restore) {
      restore();
      restore = null;
    }
  });

  it("derives supportsTools from openai-chat-completions schema entry", async () => {
    const ctrl = mockFetchOnce([
      {
        status: 200,
        body: {
          model_name: "owner/model",
          type: "text-generation",
          tags: ["chat"],
          description: "A nice chat model",
          deprecated: 0,
          replaced_by: null,
          max_tokens: 16384,
          max_output_tokens: 4096,
          pricing: {
            type: "tokens",
            cents_per_input_token: 0.00001,
            cents_per_output_token: 0.00002,
          },
          schemas: [
            { key: "openai-chat-completions" },
            { key: "deepinfra-text" },
          ],
        },
      },
    ]);
    restore = ctrl.restore;

    const strategy = new DeepInfraStrategy();
    const detail = await strategy.fetchModelDetail("test-key", "owner/model");
    expect(detail).not.toBeNull();
    expect(detail!.capabilities.supportsTools).toBe(true);
    expect(detail!.capabilities.contextLength).toBe(16384);
    expect(detail!.capabilities.maxOutputTokens).toBe(4096);
    expect(detail!.capabilities.supportsThinking).toBe(false);
    expect(detail!.deprecated).toBe(false);
    expect(detail!.replacedBy).toBe(null);
    expect(ctrl.calls[0]!.url).toBe(
      "https://api.deepinfra.com/models/owner%2Fmodel",
    );
  });

  it("returns false for supportsTools when schemas lacks openai-chat-completions", async () => {
    const ctrl = mockFetchOnce([
      {
        status: 200,
        body: {
          model_name: "owner/model",
          type: "text-generation",
          tags: [],
          description: null,
          deprecated: 0,
          max_tokens: 4096,
          schemas: [{ key: "deepinfra-text" }],
        },
      },
    ]);
    restore = ctrl.restore;

    const strategy = new DeepInfraStrategy();
    const detail = await strategy.fetchModelDetail(null, "owner/model");
    expect(detail).not.toBeNull();
    expect(detail!.capabilities.supportsTools).toBe(false);
  });

  it("returns null on 404", async () => {
    const ctrl = mockFetchOnce([{ status: 404, bodyText: "" }]);
    restore = ctrl.restore;

    const strategy = new DeepInfraStrategy();
    const detail = await strategy.fetchModelDetail("k", "missing/model");
    expect(detail).toBeNull();
  });

  it("returns null on other non-200 without throwing", async () => {
    const ctrl = mockFetchOnce([{ status: 500, bodyText: "" }]);
    restore = ctrl.restore;

    const strategy = new DeepInfraStrategy();
    const detail = await strategy.fetchModelDetail("k", "owner/model");
    expect(detail).toBeNull();
  });

  it("derives supportsVision from tags", async () => {
    const ctrl = mockFetchOnce([
      {
        status: 200,
        body: {
          model_name: "owner/vlm",
          type: "text-generation",
          tags: ["multimodal"],
          deprecated: 0,
          max_tokens: 8192,
          schemas: [{ key: "openai-chat-completions" }],
        },
      },
    ]);
    restore = ctrl.restore;

    const strategy = new DeepInfraStrategy();
    const detail = await strategy.fetchModelDetail(null, "owner/vlm");
    expect(detail!.capabilities.supportsVision).toBe(true);
  });

  it("populates enrichment from version/quantization/mmlu/cover_img/featured + schema keys", async () => {
    const ctrl = mockFetchOnce([
      {
        status: 200,
        body: {
          model_name: "owner/model",
          type: "text-generation",
          tags: ["chat"],
          version: "1.2.3",
          quantization: "fp8",
          mmlu: 0.812,
          cover_img_url: "https://example.com/cover.png",
          featured: true,
          deprecated: 0,
          max_tokens: 8192,
          schemas: [
            { key: "openai-chat-completions" },
            { key: "deepinfra-text" },
            { /* no key */ },
          ],
        },
      },
    ]);
    restore = ctrl.restore;

    const strategy = new DeepInfraStrategy();
    const detail = await strategy.fetchModelDetail("k", "owner/model");
    expect(detail!.enrichment).not.toBeNull();
    expect(detail!.enrichment!.version).toBe("1.2.3");
    expect(detail!.enrichment!.quantization).toBe("fp8");
    expect(detail!.enrichment!.mmlu).toBe(0.812);
    expect(detail!.enrichment!.coverImageUrl).toBe(
      "https://example.com/cover.png",
    );
    expect(detail!.enrichment!.featured).toBe(true);
    // Empty-key schema entry is filtered out.
    expect(detail!.enrichment!.schemas).toEqual([
      "openai-chat-completions",
      "deepinfra-text",
    ]);
  });

  it("returns null/empty enrichment fields when provider omits them", async () => {
    const ctrl = mockFetchOnce([
      {
        status: 200,
        body: {
          model_name: "owner/bare",
          type: "text-generation",
          tags: [],
          deprecated: 0,
          max_tokens: 4096,
          schemas: [],
        },
      },
    ]);
    restore = ctrl.restore;

    const strategy = new DeepInfraStrategy();
    const detail = await strategy.fetchModelDetail("k", "owner/bare");
    expect(detail!.enrichment).not.toBeNull();
    expect(detail!.enrichment!.version).toBeNull();
    expect(detail!.enrichment!.quantization).toBeNull();
    expect(detail!.enrichment!.mmlu).toBeNull();
    expect(detail!.enrichment!.coverImageUrl).toBeNull();
    expect(detail!.enrichment!.featured).toBe(false);
    expect(detail!.enrichment!.schemas).toEqual([]);
  });
});

describe("DeepInfraStrategy.probeConnectivity", () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    if (restore) {
      restore();
      restore = null;
    }
  });

  it("returns ok on 200", async () => {
    const ctrl = mockFetchOnce([{ status: 200, body: [] }]);
    restore = ctrl.restore;
    const result = await new DeepInfraStrategy().probeConnectivity("k");
    expect(result.ok).toBe(true);
  });

  it("returns not-ok with 'Invalid API key' on 401", async () => {
    const ctrl = mockFetchOnce([{ status: 401, bodyText: "" }]);
    restore = ctrl.restore;
    const result = await new DeepInfraStrategy().probeConnectivity("bad");
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("Invalid API key");
  });

  it("returns not-ok with 'Invalid API key' on 403", async () => {
    const ctrl = mockFetchOnce([{ status: 403, bodyText: "" }]);
    restore = ctrl.restore;
    const result = await new DeepInfraStrategy().probeConnectivity("bad");
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("Invalid API key");
  });

  it("returns 'Upstream unavailable' on 503", async () => {
    const ctrl = mockFetchOnce([{ status: 503, bodyText: "" }]);
    restore = ctrl.restore;
    const result = await new DeepInfraStrategy().probeConnectivity("k");
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("Upstream unavailable");
  });

  it("never throws on network error", async () => {
    const ctrl = mockFetchOnce([{ throwError: new Error("ECONNRESET") }]);
    restore = ctrl.restore;
    const result = await new DeepInfraStrategy().probeConnectivity("k");
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("Upstream unavailable");
  });
});

describe("DeepInfraStrategy.normalizeId / inferCapabilities", () => {
  it("returns the raw id unchanged", () => {
    const strategy = new DeepInfraStrategy();
    expect(strategy.normalizeId("meta-llama/Llama-3-8B")).toBe(
      "meta-llama/Llama-3-8B",
    );
  });

  it("infers capabilities from a list row including pricing", () => {
    const strategy = new DeepInfraStrategy();
    const caps = strategy.inferCapabilities({
      model_name: "owner/model",
      type: "text-generation",
      tags: ["vision"],
      max_tokens: 4096,
      pricing: {
        type: "tokens",
        cents_per_input_token: 0.00001,
        cents_per_output_token: 0.00003,
      },
    });
    expect(caps.contextLength).toBe(4096);
    expect(caps.supportsVision).toBe(true);
    expect(caps.supportsTools).toBe(true);
    expect(caps.supportsThinking).toBe(false);
    expect(caps.tier).toBe(null);
    expect(caps.pricing!.inputPerMillion).toBeCloseTo(0.1, 6);
  });

  it("returns empty capabilities for non-object input", () => {
    const strategy = new DeepInfraStrategy();
    expect(strategy.inferCapabilities(null)).toEqual({});
    expect(strategy.inferCapabilities("string")).toEqual({});
  });
});
