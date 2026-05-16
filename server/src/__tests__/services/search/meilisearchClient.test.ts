import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SearchService } from "../../../services/search/meilisearchClient.js";
import {
  _setCapabilitiesRuntimeForTesting,
  type CapabilitiesRuntime,
} from "../../../bootstrap/initCapabilities.js";
import { createResolver } from "../../../services/capabilities/resolver.js";
import { createBreaker } from "../../../services/capabilities/breaker.js";
import { createHostStore } from "../../../services/hosts/hostStore.js";
import { createBindingHistory } from "../../../services/hosts/bindingHistory.js";
import { createBindingStore } from "../../../services/hosts/bindingStore.js";

// Tests for URL construction, auth headers, error handling, and response
// parsing. Uses Bun.serve for mock servers -- no live Meilisearch needed.
//
// Phase C+1 (2026-05-14): default URL resolves via the capabilities
// runtime (`resolveCapabilityBaseUrl("search-index")`) instead of
// `MELMBOX_HOST`. Without a runtime or env override, the URL is "" and
// `isAvailable()` returns false (graceful degrade).

describe("SearchService", () => {
  beforeEach(() => {
    // Ensures the SearchService can be instantiated cleanly between tests.
    new SearchService();
  });

  describe("configuration", () => {
    it("uses empty URL by default (no env, no runtime → consumer degrades)", () => {
      _setCapabilitiesRuntimeForTesting(null);
      const svc = new SearchService();
      const url = svc.buildUrl("/health");
      expect(url).toBe("/health");
      _setCapabilitiesRuntimeForTesting(null);
    });

    describe("with a bound search-index capability", () => {
      let dir: string;

      beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), "meili-default-"));
        const hosts = createHostStore(join(dir, "hosts.json"));
        hosts.upsert({
          id: "h1",
          label: "fixture",
          hostname: "fixturehost",
          createdAt: "1",
          services: [
            { providerId: "meilisearch", port: 7700, enabled: true, auth: null },
          ],
        });
        const bindings = createBindingStore({
          bindingsPath: join(dir, "bindings.json"),
          history: createBindingHistory(join(dir, "history.json")),
        });
        bindings.set("search-index", { hostId: "h1", providerId: "meilisearch" });
        const breaker = createBreaker({ now: () => 0 });
        const resolver = createResolver({ hosts, bindings, breaker });
        const runtime: CapabilitiesRuntime = {
          resolver, hosts, bindings,
          hostHealthEmitter: new EventEmitter(),
          circuitStateEmitter: new EventEmitter(),
          monitor: null,
        };
        _setCapabilitiesRuntimeForTesting(runtime);
      });

      afterEach(() => {
        _setCapabilitiesRuntimeForTesting(null);
        rmSync(dir, { recursive: true, force: true });
      });

      it("builds URLs against the bound host when no env override", () => {
        const svc = new SearchService();
        expect(svc.buildUrl("/health")).toBe("http://fixturehost:7700/health");
        expect(svc.buildUrl("/indexes/web_content/search")).toBe(
          "http://fixturehost:7700/indexes/web_content/search"
        );
        expect(svc.buildUrl("/indexes/web_content/documents")).toBe(
          "http://fixturehost:7700/indexes/web_content/documents"
        );
      });
    });

    it("includes Bearer auth header with configured key", async () => {
      let receivedAuth = "";
      const server = Bun.serve({
        port: 0,
        fetch(req) {
          receivedAuth = req.headers.get("Authorization") ?? "";
          return new Response(JSON.stringify({ hits: [] }), {
            headers: { "Content-Type": "application/json" },
          });
        },
      });
      try {
        process.env.MEILISEARCH_URL = `http://localhost:${server.port}`;
        process.env.MEILISEARCH_KEY = "test-key";
        const svc = new SearchService();
        await svc.search("test");
        expect(receivedAuth).toBe("Bearer test-key");
      } finally {
        server.stop();
        delete process.env.MEILISEARCH_URL;
        delete process.env.MEILISEARCH_KEY;
      }
    });
  });

  describe("isAvailable", () => {
    it("returns false when Meilisearch is unreachable", async () => {
      const originalEnv = process.env.MEILISEARCH_URL;
      process.env.MEILISEARCH_URL = "http://127.0.0.1:19998";
      process.env.MEILISEARCH_TIMEOUT_MS = "500";
      const unreachableService = new SearchService();
      process.env.MEILISEARCH_URL = originalEnv;
      delete process.env.MEILISEARCH_TIMEOUT_MS;

      const available = await unreachableService.isAvailable();
      expect(available).toBe(false);
    });

    it("returns true when health endpoint responds correctly", async () => {
      const server = Bun.serve({
        port: 0,
        fetch(req) {
          const url = new URL(req.url);
          if (url.pathname === "/health") {
            return new Response(
              JSON.stringify({ status: "available" }),
              { headers: { "Content-Type": "application/json" } }
            );
          }
          return new Response("Not found", { status: 404 });
        },
      });

      try {
        process.env.MEILISEARCH_URL = `http://localhost:${server.port}`;
        const svc = new SearchService();

        const available = await svc.isAvailable();
        expect(available).toBe(true);
      } finally {
        server.stop();
        delete process.env.MEILISEARCH_URL;
      }
    });

    it("returns false when health status is not 'available'", async () => {
      const server = Bun.serve({
        port: 0,
        fetch() {
          return new Response(
            JSON.stringify({ status: "maintenance" }),
            { headers: { "Content-Type": "application/json" } }
          );
        },
      });

      try {
        process.env.MEILISEARCH_URL = `http://localhost:${server.port}`;
        const svc = new SearchService();

        const available = await svc.isAvailable();
        expect(available).toBe(false);
      } finally {
        server.stop();
        delete process.env.MEILISEARCH_URL;
      }
    });
  });

  describe("search", () => {
    it("returns empty array when Meilisearch is unreachable", async () => {
      const originalEnv = process.env.MEILISEARCH_URL;
      process.env.MEILISEARCH_URL = "http://127.0.0.1:19998";
      process.env.MEILISEARCH_TIMEOUT_MS = "500";
      const unreachableService = new SearchService();
      process.env.MEILISEARCH_URL = originalEnv;
      delete process.env.MEILISEARCH_TIMEOUT_MS;

      const results = await unreachableService.search("test query");
      expect(results).toEqual([]);
    });

    it("returns empty array on server error", async () => {
      const server = Bun.serve({
        port: 0,
        fetch() {
          return new Response("Internal error", { status: 500 });
        },
      });

      try {
        process.env.MEILISEARCH_URL = `http://localhost:${server.port}`;
        const svc = new SearchService();

        const results = await svc.search("test");
        expect(results).toEqual([]);
      } finally {
        server.stop();
        delete process.env.MEILISEARCH_URL;
      }
    });

    it("parses search hits correctly", async () => {
      const server = Bun.serve({
        port: 0,
        fetch(req) {
          const url = new URL(req.url);
          if (
            req.method === "POST" &&
            url.pathname === "/indexes/web_content/search"
          ) {
            return new Response(
              JSON.stringify({
                hits: [
                  {
                    id: "doc_1",
                    url: "https://example.com/page",
                    title: "Example Page",
                    content: "Full content here",
                    _formatted: {
                      title: "Example Page",
                      content: "...highlighted snippet...",
                    },
                    _rankingScore: 0.92,
                  },
                  {
                    id: "doc_2",
                    url: "https://example.com/other",
                    title: "Other Page",
                    content: "Other content",
                    _rankingScore: 0.75,
                  },
                ],
              }),
              { headers: { "Content-Type": "application/json" } }
            );
          }
          return new Response("Not found", { status: 404 });
        },
      });

      try {
        process.env.MEILISEARCH_URL = `http://localhost:${server.port}`;
        const svc = new SearchService();

        const results = await svc.search("example", "web_content", 5);
        expect(results).toHaveLength(2);

        expect(results[0].id).toBe("doc_1");
        expect(results[0].url).toBe("https://example.com/page");
        expect(results[0].title).toBe("Example Page");
        // Should prefer _formatted content for highlights
        expect(results[0].content).toBe("...highlighted snippet...");
        expect(results[0].score).toBe(0.92);

        expect(results[1].id).toBe("doc_2");
        expect(results[1].score).toBe(0.75);
      } finally {
        server.stop();
        delete process.env.MEILISEARCH_URL;
      }
    });

    it("sends authorization header with requests", async () => {
      let receivedAuth = "";

      const server = Bun.serve({
        port: 0,
        fetch(req) {
          receivedAuth = req.headers.get("Authorization") ?? "";
          return new Response(JSON.stringify({ hits: [] }), {
            headers: { "Content-Type": "application/json" },
          });
        },
      });

      try {
        process.env.MEILISEARCH_URL = `http://localhost:${server.port}`;
        process.env.MEILISEARCH_KEY = "test-api-key";
        const svc = new SearchService();

        await svc.search("test");
        expect(receivedAuth).toBe("Bearer test-api-key");
      } finally {
        server.stop();
        delete process.env.MEILISEARCH_URL;
        delete process.env.MEILISEARCH_KEY;
      }
    });

    it("uses correct index in URL path", async () => {
      let receivedPath = "";

      const server = Bun.serve({
        port: 0,
        fetch(req) {
          receivedPath = new URL(req.url).pathname;
          return new Response(JSON.stringify({ hits: [] }), {
            headers: { "Content-Type": "application/json" },
          });
        },
      });

      try {
        process.env.MEILISEARCH_URL = `http://localhost:${server.port}`;
        const svc = new SearchService();

        await svc.search("query", "my_custom_index");
        expect(receivedPath).toBe("/indexes/my_custom_index/search");
      } finally {
        server.stop();
        delete process.env.MEILISEARCH_URL;
      }
    });

    it("defaults to web_content index", async () => {
      let receivedPath = "";

      const server = Bun.serve({
        port: 0,
        fetch(req) {
          receivedPath = new URL(req.url).pathname;
          return new Response(JSON.stringify({ hits: [] }), {
            headers: { "Content-Type": "application/json" },
          });
        },
      });

      try {
        process.env.MEILISEARCH_URL = `http://localhost:${server.port}`;
        const svc = new SearchService();

        await svc.search("query");
        expect(receivedPath).toBe("/indexes/web_content/search");
      } finally {
        server.stop();
        delete process.env.MEILISEARCH_URL;
      }
    });

    it("sends correct request body with query and limit", async () => {
      let receivedBody: Record<string, unknown> = {};

      const server = Bun.serve({
        port: 0,
        async fetch(req) {
          receivedBody = (await req.json()) as Record<string, unknown>;
          return new Response(JSON.stringify({ hits: [] }), {
            headers: { "Content-Type": "application/json" },
          });
        },
      });

      try {
        process.env.MEILISEARCH_URL = `http://localhost:${server.port}`;
        const svc = new SearchService();

        await svc.search("my query", "web_content", 3);
        expect(receivedBody.q).toBe("my query");
        expect(receivedBody.limit).toBe(3);
      } finally {
        server.stop();
        delete process.env.MEILISEARCH_URL;
      }
    });
  });

  describe("index", () => {
    it("throws on server error", async () => {
      const originalEnv = process.env.MEILISEARCH_URL;
      process.env.MEILISEARCH_URL = "http://127.0.0.1:19998";
      process.env.MEILISEARCH_TIMEOUT_MS = "500";
      const unreachableService = new SearchService();
      process.env.MEILISEARCH_URL = originalEnv;
      delete process.env.MEILISEARCH_TIMEOUT_MS;

      try {
        await unreachableService.index({
          url: "https://example.com",
          title: "Test",
          content: "content",
        });
        expect(true).toBe(false);
      } catch (err) {
        expect((err as Error).message).toContain("Meilisearch");
      }
    });

    it("returns task UID from response", async () => {
      const server = Bun.serve({
        port: 0,
        fetch(req) {
          const url = new URL(req.url);
          if (
            req.method === "POST" &&
            url.pathname === "/indexes/web_content/documents"
          ) {
            return new Response(
              JSON.stringify({ taskUid: 42 }),
              { headers: { "Content-Type": "application/json" } }
            );
          }
          return new Response("Not found", { status: 404 });
        },
      });

      try {
        process.env.MEILISEARCH_URL = `http://localhost:${server.port}`;
        const svc = new SearchService();

        const uid = await svc.index({
          url: "https://example.com/new",
          title: "New Page",
          content: "Some content to index",
        });
        expect(uid).toBe("42");
      } finally {
        server.stop();
        delete process.env.MEILISEARCH_URL;
      }
    });

    it("sends document with generated ID and indexedAt", async () => {
      let receivedDocs: Array<Record<string, unknown>> = [];

      const server = Bun.serve({
        port: 0,
        async fetch(req) {
          receivedDocs = (await req.json()) as Array<
            Record<string, unknown>
          >;
          return new Response(JSON.stringify({ taskUid: 1 }), {
            headers: { "Content-Type": "application/json" },
          });
        },
      });

      try {
        process.env.MEILISEARCH_URL = `http://localhost:${server.port}`;
        const svc = new SearchService();

        await svc.index({
          url: "https://example.com/page",
          title: "Page Title",
          content: "Page content",
        });

        expect(receivedDocs).toHaveLength(1);
        expect(receivedDocs[0].url).toBe("https://example.com/page");
        expect(receivedDocs[0].title).toBe("Page Title");
        expect(receivedDocs[0].content).toBe("Page content");
        expect(typeof receivedDocs[0].id).toBe("string");
        expect((receivedDocs[0].id as string).startsWith("doc_")).toBe(
          true
        );
        expect(typeof receivedDocs[0].indexedAt).toBe("string");
      } finally {
        server.stop();
        delete process.env.MEILISEARCH_URL;
      }
    });

    it("indexes to a custom index name", async () => {
      let receivedPath = "";

      const server = Bun.serve({
        port: 0,
        fetch(req) {
          receivedPath = new URL(req.url).pathname;
          return new Response(JSON.stringify({ taskUid: 1 }), {
            headers: { "Content-Type": "application/json" },
          });
        },
      });

      try {
        process.env.MEILISEARCH_URL = `http://localhost:${server.port}`;
        const svc = new SearchService();

        await svc.index(
          {
            url: "https://example.com",
            title: "Test",
            content: "content",
          },
          "docs_index"
        );
        expect(receivedPath).toBe("/indexes/docs_index/documents");
      } finally {
        server.stop();
        delete process.env.MEILISEARCH_URL;
      }
    });

    it("generates deterministic IDs for the same URL", async () => {
      let docs1: Array<Record<string, unknown>> = [];
      let docs2: Array<Record<string, unknown>> = [];
      let callCount = 0;

      const server = Bun.serve({
        port: 0,
        async fetch(req) {
          const body = (await req.json()) as Array<
            Record<string, unknown>
          >;
          callCount++;
          if (callCount === 1) docs1 = body;
          else docs2 = body;
          return new Response(JSON.stringify({ taskUid: callCount }), {
            headers: { "Content-Type": "application/json" },
          });
        },
      });

      try {
        process.env.MEILISEARCH_URL = `http://localhost:${server.port}`;
        const svc = new SearchService();

        await svc.index({
          url: "https://example.com/same-url",
          title: "First",
          content: "content 1",
        });
        await svc.index({
          url: "https://example.com/same-url",
          title: "Second",
          content: "content 2",
        });

        // Same URL should produce the same document ID
        expect(docs1[0].id).toBe(docs2[0].id);
      } finally {
        server.stop();
        delete process.env.MEILISEARCH_URL;
      }
    });
  });

  describe("error messages", () => {
    it("includes service name in connection error", async () => {
      const originalEnv = process.env.MEILISEARCH_URL;
      process.env.MEILISEARCH_URL = "http://127.0.0.1:19998";
      process.env.MEILISEARCH_TIMEOUT_MS = "500";
      const svc = new SearchService();
      process.env.MEILISEARCH_URL = originalEnv;
      delete process.env.MEILISEARCH_TIMEOUT_MS;

      try {
        await svc.index({
          url: "https://example.com",
          title: "Test",
          content: "x",
        });
        expect(true).toBe(false);
      } catch (err) {
        const msg = (err as Error).message;
        expect(
          msg.includes("Meilisearch unreachable") ||
            msg.includes("Meilisearch request timed out")
        ).toBe(true);
      }
    });
  });
});
