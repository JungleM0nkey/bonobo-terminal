import { describe, it, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { crawl4aiWebFetchClient } from "../../../../../services/providers/crawl4ai/clients/webFetch.js";
import type { ServiceHandle } from "../../../../../services/providers/types.js";

interface FixtureState {
  /** Response payload returned by POST /md. */
  mdResponse: Record<string, unknown>;
  /** Response payload returned by POST /crawl. */
  crawlResponse: Record<string, unknown>;
  /** Captured request bodies keyed by `${method} ${path}`. */
  captured: Map<string, unknown>;
}

const state: FixtureState = {
  mdResponse: {},
  crawlResponse: {},
  captured: new Map(),
};

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const path = url.pathname;
      const method = req.method;
      const key = `${method} ${path}`;
      let bodyJson: unknown = undefined;
      if (method !== "GET" && method !== "HEAD") {
        try {
          bodyJson = await req.json();
        } catch {
          bodyJson = undefined;
        }
      }
      state.captured.set(key, bodyJson);

      if (method === "GET" && path === "/health") {
        return Response.json({ status: "ok" });
      }
      if (method === "POST" && path === "/md") {
        return Response.json(state.mdResponse);
      }
      if (method === "POST" && path === "/crawl") {
        return Response.json(state.crawlResponse);
      }
      return new Response("not found", { status: 404 });
    },
  });
  baseUrl = `http://localhost:${server.port}`;
});
afterAll(() => server.stop());

beforeEach(() => {
  state.mdResponse = {};
  state.crawlResponse = {};
  state.captured.clear();
});

function buildHandle(): ServiceHandle {
  return {
    hostId: "h",
    hostname: "localhost",
    port: server.port ?? 0,
    auth: null,
    baseUrl,
    getHeaders: () => ({}),
  };
}

describe("crawl4aiWebFetchClient", () => {
  it("fetch returns markdown + title from /md response", async () => {
    state.mdResponse = {
      markdown: "# Hello\nworld",
      title: "Hello",
      html: "<h1>Hello</h1>",
      meta: { author: "alice" },
    };
    const client = crawl4aiWebFetchClient(buildHandle());
    const result = await client.fetch("https://example.com/x");
    expect(state.captured.get("POST /md")).toEqual({
      url: "https://example.com/x",
      only_text: false,
    });
    expect(result.url).toBe("https://example.com/x");
    expect(result.markdown).toBe("# Hello\nworld");
    expect(result.title).toBe("Hello");
    expect(result.html).toBe("<h1>Hello</h1>");
    expect(result.metadata).toEqual({ author: "alice" });
  });

  it("fetch handles missing optional fields (markdown only)", async () => {
    state.mdResponse = { markdown: "just markdown" };
    const client = crawl4aiWebFetchClient(buildHandle());
    const result = await client.fetch("https://example.com/min");
    expect(result.markdown).toBe("just markdown");
    expect(result.url).toBe("https://example.com/min");
    expect(result.title).toBeUndefined();
    expect(result.html).toBeUndefined();
    expect(result.metadata).toBeUndefined();
  });

  it("fetch falls back to markdown=\"\" when response has no markdown field", async () => {
    state.mdResponse = { title: "no body" };
    const client = crawl4aiWebFetchClient(buildHandle());
    const result = await client.fetch("https://example.com/empty");
    expect(result.markdown).toBe("");
    expect(result.title).toBe("no body");
  });

  it("crawl returns multiple pages with depth + maxPages forwarded", async () => {
    state.crawlResponse = {
      pages: [
        { url: "https://example.com/a", markdown: "a", title: "A" },
        { url: "https://example.com/b", markdown: "b" },
        { url: "https://example.com/c", markdown: "c", title: "C" },
      ],
    };
    const client = crawl4aiWebFetchClient(buildHandle());
    const results = await client.crawl("https://example.com/", {
      depth: 2,
      maxPages: 5,
    });
    expect(state.captured.get("POST /crawl")).toEqual({
      url: "https://example.com/",
      max_depth: 2,
      max_pages: 5,
    });
    expect(results).toHaveLength(3);
    expect(results[0]!.url).toBe("https://example.com/a");
    expect(results[0]!.markdown).toBe("a");
    expect(results[0]!.title).toBe("A");
    expect(results[1]!.title).toBeUndefined();
    expect(results[2]!.markdown).toBe("c");
  });

  it("crawl returns [] when response is {}", async () => {
    state.crawlResponse = {};
    const client = crawl4aiWebFetchClient(buildHandle());
    const results = await client.crawl("https://example.com/", {
      depth: 1,
      maxPages: 3,
    });
    expect(results).toEqual([]);
  });
});
