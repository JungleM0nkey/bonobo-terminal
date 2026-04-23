/**
 * Fetch-spy unit tests for `searchModels`.
 *
 * Complements the integration tests in `modelPortal.live.ts` by asserting
 * the URL shape, header composition, and response-parsing logic of our
 * code deterministically, without network. Runs on every `bun test`.
 *
 * The expand-param bug (comma-separated vs repeated) that reached main in
 * April 2026 shipped because the one integration test that would have
 * caught it was gated behind `HF_TEST_TOKEN` and silently short-circuited
 * when the env var was unset. These unit tests close that gap: they run
 * unconditionally and exercise our request-building + response-parsing
 * logic against a canned HF response.
 *
 * Pattern cribbed from `modelPortal.hfUrlShape.test.ts`. The real global
 * `fetch` is monkey-patched; each call records the URL and headers and
 * returns a synthetic response body.
 */
import { describe, it, expect, afterEach, beforeEach } from "bun:test";
import { searchModels } from "../../services/modelPortal.js";
import type { HFSearchResult } from "../../types/modelPortal.js";

interface CapturedRequest {
  url: string;
  headers: Record<string, string>;
}

let originalFetch: typeof fetch;
let captured: CapturedRequest[] = [];

function installFetchSpy(responseBody: unknown, status = 200): void {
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
        headers[k] = v;
      });
    } else {
      for (const [k, v] of Object.entries(rawHeaders)) {
        headers[k] = v as string;
      }
    }
    captured.push({ url: urlStr, headers });
    return new Response(JSON.stringify(responseBody), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
}

function uninstallFetchSpy(): void {
  globalThis.fetch = originalFetch;
  captured = [];
}

/** Unique query string per-test so the module-level search cache doesn't
 *  hand us back a cached result and skip the fetch spy. */
function uniqueQuery(): string {
  return `fetch-spy-${Date.now()}-${Math.random()}`;
}

describe("searchModels — URL shape", () => {
  afterEach(uninstallFetchSpy);

  it("builds a URL with filter=gguf, the requested search query, and repeated expand= params", async () => {
    installFetchSpy([]);
    const q = uniqueQuery();
    await searchModels({ q, limit: 5 });
    expect(captured.length).toBe(1);
    const url = captured[0]!.url;
    // filter=gguf always applied
    expect(url).toContain("filter=gguf");
    // search query is forwarded (URL-encoded)
    expect(url).toContain(`search=${encodeURIComponent(q)}`);
    // limit forwarded
    expect(url).toContain("limit=5");
    // expand must be REPEATED, not comma-separated
    const expandMatches = url.match(/[?&]expand=/g) ?? [];
    expect(expandMatches.length).toBeGreaterThan(1);
    // Never URL-encoded commas in expand values (would indicate comma-separated)
    expect(url).not.toMatch(/expand=[^&]*%2C/i);
  });

  it("defaults sort to 'downloads' and direction to -1 when caller omits them", async () => {
    installFetchSpy([]);
    await searchModels({ q: uniqueQuery() });
    const url = captured[0]!.url;
    expect(url).toContain("sort=downloads");
    expect(url).toContain("direction=-1");
    // And default limit fallback of 30
    expect(url).toContain("limit=30");
  });

  it("forwards cursor when provided", async () => {
    installFetchSpy([]);
    const cursor = "cursor-xyz";
    await searchModels({ q: uniqueQuery(), cursor });
    const url = captured[0]!.url;
    expect(url).toContain(`cursor=${cursor}`);
  });
});

describe("searchModels — Authorization header", () => {
  let savedToken: string | undefined;
  beforeEach(() => {
    savedToken = process.env.HF_TOKEN;
  });
  afterEach(() => {
    if (savedToken === undefined) delete process.env.HF_TOKEN;
    else process.env.HF_TOKEN = savedToken;
    uninstallFetchSpy();
  });

  it("includes Bearer token when HF_TOKEN is set", async () => {
    process.env.HF_TOKEN = "hf_test_token_for_header_assert";
    installFetchSpy([]);
    await searchModels({ q: uniqueQuery() });
    const auth = captured[0]!.headers["Authorization"] ?? captured[0]!.headers["authorization"];
    expect(auth).toBe("Bearer hf_test_token_for_header_assert");
  });

  it("omits Authorization header when HF_TOKEN is unset", async () => {
    delete process.env.HF_TOKEN;
    installFetchSpy([]);
    await searchModels({ q: uniqueQuery() });
    const auth = captured[0]!.headers["Authorization"] ?? captured[0]!.headers["authorization"];
    expect(auth).toBeUndefined();
  });
});

describe("searchModels — response parsing", () => {
  afterEach(uninstallFetchSpy);

  it("drops siblings whose rfilename doesn't end in .gguf", async () => {
    installFetchSpy([
      {
        id: "owner/repo",
        author: "owner",
        downloads: 10,
        likes: 3,
        tags: ["text-generation"],
        lastModified: "2026-01-01T00:00:00Z",
        gated: false,
        siblings: [
          { rfilename: "keep-Q4_K_M.gguf", size: 100 },
          { rfilename: "README.md", size: 1 },
          { rfilename: "config.json", size: 2 },
          { rfilename: "also-keep-Q8_0.gguf", size: 200 },
          { rfilename: "tokenizer.json", size: 3 },
        ],
      },
    ]);
    const results = await searchModels({ q: uniqueQuery() });
    expect(results).toHaveLength(1);
    const siblings = results[0]!.siblings;
    expect(siblings).toHaveLength(2);
    expect(siblings.every((s) => s.rfilename.endsWith(".gguf"))).toBe(true);
    expect(siblings.map((s) => s.rfilename).sort()).toEqual([
      "also-keep-Q8_0.gguf",
      "keep-Q4_K_M.gguf",
    ]);
  });

  it("normalises each result to include id, author, downloads, likes, tags, siblings, gated, lastModified", async () => {
    installFetchSpy([
      {
        id: "acme/model-a",
        author: "acme",
        downloads: 42,
        likes: 7,
        tags: ["a", "b"],
        lastModified: "2026-02-01T12:00:00Z",
        gated: "manual",
        siblings: [{ rfilename: "m.Q4_K_M.gguf", size: 500 }],
      },
    ]);
    const results = await searchModels({ q: uniqueQuery() });
    expect(results).toHaveLength(1);
    const r: HFSearchResult = results[0]!;
    expect(r.id).toBe("acme/model-a");
    expect(r.author).toBe("acme");
    expect(r.downloads).toBe(42);
    expect(r.likes).toBe(7);
    expect(r.tags).toEqual(["a", "b"]);
    expect(r.lastModified).toBe("2026-02-01T12:00:00Z");
    expect(r.gated).toBe("manual");
    expect(r.siblings).toEqual([{ rfilename: "m.Q4_K_M.gguf", size: 500 }]);
  });

  it("coerces numeric fields and defaults missing optionals without crashing", async () => {
    installFetchSpy([
      {
        id: "partial/repo",
        // author missing
        // downloads missing → defaults to 0
        // likes missing → defaults to 0
        // tags missing → defaults to []
        // lastModified missing → defaults to ""
        // gated missing → defaults to false
        // siblings missing → defaults to []
      },
    ]);
    const results = await searchModels({ q: uniqueQuery() });
    expect(results).toHaveLength(1);
    const r = results[0]!;
    expect(r.id).toBe("partial/repo");
    expect(r.author).toBe("");
    expect(r.downloads).toBe(0);
    expect(r.likes).toBe(0);
    expect(r.tags).toEqual([]);
    expect(r.lastModified).toBe("");
    expect(r.gated).toBe(false);
    expect(r.siblings).toEqual([]);
  });

  it("returns [] (not a crash) when HF responds with an empty array", async () => {
    installFetchSpy([]);
    const results = await searchModels({ q: uniqueQuery() });
    expect(results).toEqual([]);
  });

  it("throws a descriptive error when HF returns a non-2xx status", async () => {
    installFetchSpy([], 400);
    await expect(searchModels({ q: uniqueQuery() })).rejects.toThrow(/HF search failed: 400/);
  });
});
