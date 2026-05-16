import { describe, it, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { meilisearchSearchIndexClient } from "../../../../../services/providers/meilisearch/clients/searchIndex.js";
import type { ServiceHandle } from "../../../../../services/providers/types.js";

interface FixtureState {
  /** When true, POST /indexes returns 409 (already exists). */
  existingIndex: boolean;
  /** Response payload returned by POST /indexes/test/search. */
  searchHits: Array<Record<string, unknown>>;
  /** Captured request bodies keyed by `${method} ${path}`. */
  captured: Map<string, unknown>;
}

const state: FixtureState = {
  existingIndex: false,
  searchHits: [],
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
        return Response.json({ status: "available" });
      }
      if (method === "POST" && path === "/indexes") {
        if (state.existingIndex) {
          return new Response(JSON.stringify({ code: "index_already_exists" }), {
            status: 409,
          });
        }
        return Response.json(
          { taskUid: 1, status: "enqueued" },
          { status: 202 },
        );
      }
      if (method === "POST" && path === "/indexes/test/documents") {
        return Response.json({ taskUid: 2, status: "enqueued" }, { status: 202 });
      }
      if (method === "POST" && path === "/indexes/test/search") {
        return Response.json({ hits: state.searchHits, processingTimeMs: 5 });
      }
      if (method === "POST" && path === "/indexes/test/documents/delete-batch") {
        return Response.json({ taskUid: 3, status: "enqueued" }, { status: 202 });
      }
      return new Response("not found", { status: 404 });
    },
  });
  baseUrl = `http://localhost:${server.port}`;
});
afterAll(() => server.stop());

beforeEach(() => {
  state.existingIndex = false;
  state.searchHits = [];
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

describe("meilisearchSearchIndexClient", () => {
  it("ensureIndex POSTs { uid } for a new index", async () => {
    const client = meilisearchSearchIndexClient(buildHandle());
    await client.ensureIndex("test");
    expect(state.captured.get("POST /indexes")).toEqual({ uid: "test" });
  });

  it("ensureIndex includes primaryKey when provided", async () => {
    const client = meilisearchSearchIndexClient(buildHandle());
    await client.ensureIndex("test", "doc_id");
    expect(state.captured.get("POST /indexes")).toEqual({
      uid: "test",
      primaryKey: "doc_id",
    });
  });

  it("ensureIndex swallows 409 (already exists)", async () => {
    state.existingIndex = true;
    const client = meilisearchSearchIndexClient(buildHandle());
    // Should not throw.
    await client.ensureIndex("test");
    expect(state.captured.has("POST /indexes")).toBe(true);
  });

  it("upsertDocuments POSTs the array verbatim", async () => {
    const client = meilisearchSearchIndexClient(buildHandle());
    const docs = [
      { id: 1, title: "Hello", body: "world" },
      { id: 2, title: "Foo", body: "bar" },
    ];
    await client.upsertDocuments("test", docs);
    expect(state.captured.get("POST /indexes/test/documents")).toEqual(docs);
  });

  it("search maps Meilisearch hits using _rankingScore when present", async () => {
    state.searchHits = [
      { id: 1, title: "Hello", _rankingScore: 0.95 },
      { id: 2, title: "Helm", _rankingScore: 0.82 },
    ];
    const client = meilisearchSearchIndexClient(buildHandle());
    const results = await client.search("test", "hello", { limit: 5 });
    expect(state.captured.get("POST /indexes/test/search")).toEqual({
      q: "hello",
      limit: 5,
    });
    expect(results).toHaveLength(2);
    expect(results[0]!.id).toBe("1");
    expect(results[0]!.score).toBe(0.95);
    expect(results[0]!.document).toEqual({ id: 1, title: "Hello" });
    expect(results[1]!.id).toBe("2");
    expect(results[1]!.score).toBe(0.82);
  });

  it("search falls back to positional score when _rankingScore is absent", async () => {
    state.searchHits = [
      { id: "a", title: "First" },
      { id: "b", title: "Second" },
      { id: "c", title: "Third" },
    ];
    const client = meilisearchSearchIndexClient(buildHandle());
    const results = await client.search("test", "anything");
    expect(results).toHaveLength(3);
    expect(results[0]!.score).toBeCloseTo(1.0);
    expect(results[1]!.score).toBeCloseTo(0.99);
    expect(results[2]!.score).toBeCloseTo(0.98);
  });

  it("search forwards attributesToHighlight and maps _formatted to highlights", async () => {
    state.searchHits = [
      {
        id: 7,
        title: "Hello",
        _rankingScore: 0.5,
        _formatted: { title: "<em>Hello</em>" },
      },
    ];
    const client = meilisearchSearchIndexClient(buildHandle());
    const results = await client.search("test", "hello", {
      attributesToHighlight: ["title"],
    });
    expect(state.captured.get("POST /indexes/test/search")).toEqual({
      q: "hello",
      attributesToHighlight: ["title"],
    });
    expect(results[0]!.highlights).toEqual({ title: "<em>Hello</em>" });
    // _formatted is stripped from document.
    expect(results[0]!.document).not.toHaveProperty("_formatted");
  });

  it("delete POSTs the id array to delete-batch", async () => {
    const client = meilisearchSearchIndexClient(buildHandle());
    await client.delete("test", ["a", "b", "c"]);
    expect(state.captured.get("POST /indexes/test/documents/delete-batch")).toEqual([
      "a",
      "b",
      "c",
    ]);
  });
});
