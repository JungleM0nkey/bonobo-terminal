/**
 * Regression test for the HF API `expand` param shape bug.
 *
 * HuggingFace's /api/models endpoints require `expand` as REPEATED query
 * parameters (expand=a&expand=b&expand=c). If you pass it as a single
 * comma-separated value (expand=a,b,c), HF's validator parses the literal
 * string "a,b,c" and rejects it with HTTP 400 because the literal isn't
 * in the allowed enum.
 *
 * Symptom before fix: every /api/models/search request returned HTTP 500
 * with body `{"error":"HF search failed: 400"}`. The Browse tab rendered
 * "No results." for every query.
 *
 * This test pins the URL shape of outgoing HF requests without hitting
 * the network — the real `fetch` is monkey-patched to record the URL
 * and return a minimal fake response.
 */
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { searchModels, getRepoInfo } from "../../services/modelPortal.js";

let originalFetch: typeof fetch;
let lastUrl = "";

function installFetchSpy(responseBody: unknown): void {
  originalFetch = globalThis.fetch;
  globalThis.fetch = (async (
    url: string | URL | Request,
    _init?: RequestInit,
  ): Promise<Response> => {
    lastUrl = typeof url === "string" ? url : url.toString();
    return new Response(JSON.stringify(responseBody), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
}

function uninstallFetchSpy(): void {
  globalThis.fetch = originalFetch;
  lastUrl = "";
}

function countExpandOccurrences(url: string): number {
  // Matches literal `expand=`, including both the first one (`?expand=`) and
  // subsequent ones (`&expand=`). We don't care about the value itself — only
  // the number of occurrences distinguishes comma-separated from repeated.
  return (url.match(/[?&]expand=/g) ?? []).length;
}

describe("HF URL shape — expand param", () => {
  beforeEach(() => {
    // Force cache misses by varying the query each time (caches key on params).
  });

  afterEach(() => {
    uninstallFetchSpy();
  });

  it("searchModels uses repeated expand= params (not comma-separated)", async () => {
    installFetchSpy([]);
    await searchModels({ q: `unique-${Math.random()}`, limit: 1 });
    // Must have more than one `expand=` occurrence — one per requested field.
    // Comma-separated shape would yield exactly 1 occurrence.
    expect(countExpandOccurrences(lastUrl)).toBeGreaterThan(1);
    // And none of the values should contain a URL-encoded comma (%2C) since
    // that would indicate a comma-separated list was passed.
    expect(lastUrl).not.toMatch(/expand=[^&]*%2C/i);
  });

  it("getRepoInfo uses repeated expand= params (not comma-separated)", async () => {
    installFetchSpy({
      id: "owner/repo",
      author: "owner",
      downloads: 0,
      likes: 0,
      tags: [],
      lastModified: "",
      gated: false,
      siblings: [],
      sha: "0".repeat(40),
    });
    await getRepoInfo(`owner/repo-${Math.random()}`);
    expect(countExpandOccurrences(lastUrl)).toBeGreaterThan(1);
    expect(lastUrl).not.toMatch(/expand=[^&]*%2C/i);
  });
});
