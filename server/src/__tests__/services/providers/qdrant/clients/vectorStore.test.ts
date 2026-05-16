import { describe, it, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { qdrantVectorStoreClient } from "../../../../../services/providers/qdrant/clients/vectorStore.js";
import type { ServiceHandle } from "../../../../../services/providers/types.js";

interface FixtureState {
  /** When set, PUT /collections/:name returns 409 instead of 200. */
  existingCollection: boolean;
  /** Size returned by GET /collections/:name. */
  existingSize: number;
  /** When set, GET /collections/:name returns 500. */
  statsBroken: boolean;
  /** Captured request bodies keyed by `${method} ${path}`. */
  captured: Map<string, unknown>;
}

const state: FixtureState = {
  existingCollection: false,
  existingSize: 384,
  statsBroken: false,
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

      if (method === "GET" && path === "/healthz") return new Response("ok");

      if (method === "PUT" && path === "/collections/test") {
        if (state.existingCollection) {
          return new Response(JSON.stringify({ status: "exists" }), { status: 409 });
        }
        return Response.json({ result: true });
      }
      if (method === "GET" && path === "/collections/test") {
        if (state.statsBroken) return new Response("oops", { status: 500 });
        return Response.json({
          result: {
            points_count: 42,
            config: { params: { vectors: { size: state.existingSize } } },
          },
        });
      }
      if (method === "PUT" && path === "/collections/test/points") {
        return Response.json({ result: { operation_id: 1 } });
      }
      if (method === "POST" && path === "/collections/test/points/search") {
        return Response.json({
          result: [{ id: 1, score: 0.95, payload: { text: "hello" } }],
        });
      }
      if (method === "POST" && path === "/collections/test/points/delete") {
        return Response.json({ result: { operation_id: 2 } });
      }
      return new Response("not found", { status: 404 });
    },
  });
  baseUrl = `http://localhost:${server.port}`;
});
afterAll(() => server.stop());

beforeEach(() => {
  state.existingCollection = false;
  state.existingSize = 384;
  state.statsBroken = false;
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

describe("qdrantVectorStoreClient", () => {
  it("ensureCollection PUTs vector spec on new collection", async () => {
    const client = qdrantVectorStoreClient(buildHandle());
    await client.ensureCollection("test", 384, "Cosine");
    expect(state.captured.get("PUT /collections/test")).toEqual({
      vectors: { size: 384, distance: "Cosine" },
    });
  });

  it("ensureCollection no-ops when existing size matches (409 conflict)", async () => {
    state.existingCollection = true;
    state.existingSize = 384;
    const client = qdrantVectorStoreClient(buildHandle());
    await client.ensureCollection("test", 384);
    // Both PUT and follow-up GET should have happened.
    expect(state.captured.has("PUT /collections/test")).toBe(true);
    expect(state.captured.has("GET /collections/test")).toBe(true);
  });

  it("ensureCollection throws when existing size differs from requested", async () => {
    state.existingCollection = true;
    state.existingSize = 768;
    const client = qdrantVectorStoreClient(buildHandle());
    await expect(client.ensureCollection("test", 384)).rejects.toThrow(/vector size 768/);
  });

  it("upsert sends { points: [...] }", async () => {
    const client = qdrantVectorStoreClient(buildHandle());
    await client.upsert("test", [{ id: "a", vector: [0.1, 0.2], payload: { k: 1 } }]);
    expect(state.captured.get("PUT /collections/test/points")).toEqual({
      points: [{ id: "a", vector: [0.1, 0.2], payload: { k: 1 } }],
    });
  });

  it("search returns id-as-string with score and payload", async () => {
    const client = qdrantVectorStoreClient(buildHandle());
    const results = await client.search("test", [0.1, 0.2], { limit: 5 });
    expect(results).toHaveLength(1);
    expect(results[0]).toEqual({ id: "1", score: 0.95, payload: { text: "hello" } });
    expect(state.captured.get("POST /collections/test/points/search")).toEqual({
      vector: [0.1, 0.2],
      limit: 5,
    });
  });

  it("search forwards filter when provided", async () => {
    const client = qdrantVectorStoreClient(buildHandle());
    await client.search("test", [0.0], {
      limit: 3,
      filter: { must: [{ key: "kind", match: { value: "doc" } }] },
    });
    expect(state.captured.get("POST /collections/test/points/search")).toEqual({
      vector: [0.0],
      limit: 3,
      filter: { must: [{ key: "kind", match: { value: "doc" } }] },
    });
  });

  it("delete sends { points: [ids] }", async () => {
    const client = qdrantVectorStoreClient(buildHandle());
    await client.delete("test", ["a", "b", "c"]);
    expect(state.captured.get("POST /collections/test/points/delete")).toEqual({
      points: ["a", "b", "c"],
    });
  });

  it("stats returns vectorsCount from points_count", async () => {
    const client = qdrantVectorStoreClient(buildHandle());
    const s = await client.stats("test");
    expect(s).toEqual({ vectorsCount: 42 });
  });

  it("stats returns null when GET errors", async () => {
    state.statsBroken = true;
    const client = qdrantVectorStoreClient(buildHandle());
    const s = await client.stats("test");
    expect(s).toBeNull();
  });
});
