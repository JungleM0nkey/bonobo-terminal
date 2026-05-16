import { describe, beforeAll, afterAll, expect } from "bun:test";
import { meilisearchProvider } from "../../../../services/providers/meilisearch/provider.js";
import { runProviderConformance } from "../../../../services/providers/_shared/conformance.js";
import type { ServiceHandle } from "../../../../services/providers/types.js";
import type { SearchIndexClient } from "../../../../services/capabilities/contracts.js";

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const path = url.pathname;
      const method = req.method;
      if (method === "GET" && path === "/health") {
        return Response.json({ status: "available" });
      }
      if (method === "POST" && path === "/indexes") {
        return Response.json(
          { taskUid: 1, status: "enqueued" },
          { status: 202 },
        );
      }
      if (method === "POST" && path === "/indexes/test/documents") {
        return Response.json({ taskUid: 2 }, { status: 202 });
      }
      if (method === "POST" && path === "/indexes/test/search") {
        return Response.json({
          hits: [{ id: 1, title: "Hello", _rankingScore: 0.9 }],
          processingTimeMs: 5,
        });
      }
      if (method === "POST" && path === "/indexes/test/documents/delete-batch") {
        return Response.json({ taskUid: 3 }, { status: 202 });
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

describe("meilisearch provider conformance", () => {
  runProviderConformance(meilisearchProvider, buildHandle, {
    expectProbeOk: true,
    scenarios: [
      {
        capability: "search-index",
        async exercise(client) {
          const c = client as SearchIndexClient;
          await c.ensureIndex("test");
          await c.upsertDocuments("test", [
            { id: 1, title: "Hello", body: "world" },
          ]);
          const results = await c.search("test", "hello", { limit: 5 });
          expect(results).toHaveLength(1);
          expect(results[0]!.id).toBe("1");
          expect(results[0]!.score).toBe(0.9);
          expect(results[0]!.document).toEqual({ id: 1, title: "Hello" });
          await c.delete("test", ["1"]);
        },
      },
    ],
  });
});
