import { describe, beforeAll, afterAll, expect } from "bun:test";
import { qdrantProvider } from "../../../../services/providers/qdrant/provider.js";
import { runProviderConformance } from "../../../../services/providers/_shared/conformance.js";
import type { ServiceHandle } from "../../../../services/providers/types.js";
import type { VectorStoreClient } from "../../../../services/capabilities/contracts.js";

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const path = url.pathname;
      const method = req.method;
      if (method === "GET" && path === "/healthz") return new Response("ok");
      if (method === "PUT" && path === "/collections/conf") return Response.json({ result: true });
      if (method === "GET" && path === "/collections/conf") {
        return Response.json({
          result: {
            points_count: 100,
            config: { params: { vectors: { size: 4 } } },
          },
        });
      }
      if (method === "PUT" && path === "/collections/conf/points") {
        return Response.json({ result: { operation_id: 1 } });
      }
      if (method === "POST" && path === "/collections/conf/points/search") {
        return Response.json({ result: [{ id: "a", score: 0.9, payload: { text: "x" } }] });
      }
      if (method === "POST" && path === "/collections/conf/points/delete") {
        return Response.json({ result: { operation_id: 2 } });
      }
      return new Response("not found", { status: 404 });
    },
  });
  baseUrl = `http://localhost:${server.port}`;
});
afterAll(() => server.stop());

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

describe("qdrant provider conformance", () => {
  runProviderConformance(qdrantProvider, buildHandle, {
    expectProbeOk: true,
    scenarios: [
      {
        capability: "vector-store",
        async exercise(client) {
          const c = client as VectorStoreClient;
          await c.ensureCollection("conf", 4);
          await c.upsert("conf", [{ id: "a", vector: [0.1, 0.2, 0.3, 0.4] }]);
          const results = await c.search("conf", [0.1, 0.2, 0.3, 0.4], { limit: 1 });
          expect(results).toHaveLength(1);
          expect(results[0]!.id).toBe("a");
          await c.delete("conf", ["a"]);
          const s = await c.stats("conf");
          expect(s?.vectorsCount).toBe(100);
        },
      },
    ],
  });
});
