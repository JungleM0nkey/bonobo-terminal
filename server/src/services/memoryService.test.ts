import { describe, it, expect, beforeEach } from "bun:test";
import { MemoryService } from "./memoryService.js";
import type { MemoryEntry } from "./memoryService.js";

// We test URL construction, config, error handling, and response parsing
// without requiring a live MindBase connection.

describe("MemoryService", () => {
  let service: MemoryService;

  beforeEach(() => {
    service = new MemoryService();
  });

  describe("configuration", () => {
    it("uses default MindBase URL when env var is not set", () => {
      const url = service.buildUrl("/health");
      expect(url).toBe("http://192.168.30.50:18003/health");
    });

    it("builds correct URL for memories endpoint", () => {
      const url = service.buildUrl("/memories");
      expect(url).toBe("http://192.168.30.50:18003/memories");
    });

    it("builds correct URL for search endpoint", () => {
      const url = service.buildUrl("/memories/search");
      expect(url).toBe("http://192.168.30.50:18003/memories/search");
    });

    it("builds correct URL for delete endpoint", () => {
      const id = "abc-123";
      const url = service.buildUrl(`/memories/${encodeURIComponent(id)}`);
      expect(url).toBe("http://192.168.30.50:18003/memories/abc-123");
    });

    it("builds correct URL for list with query params", () => {
      const url = service.buildUrl("/memories?limit=20&sort=recent");
      expect(url).toBe(
        "http://192.168.30.50:18003/memories?limit=20&sort=recent"
      );
    });
  });

  describe("isAvailable", () => {
    it("returns false when MindBase is unreachable", async () => {
      // Create a service pointing to a port that nothing listens on
      const originalEnv = process.env.MINDBASE_URL;
      process.env.MINDBASE_URL = "http://127.0.0.1:19999";
      process.env.MINDBASE_TIMEOUT_MS = "500";
      const unreachableService = new MemoryService();
      process.env.MINDBASE_URL = originalEnv;
      delete process.env.MINDBASE_TIMEOUT_MS;

      const available = await unreachableService.isAvailable();
      expect(available).toBe(false);
    });
  });

  describe("save", () => {
    it("throws a clear error when MindBase is unreachable", async () => {
      const originalEnv = process.env.MINDBASE_URL;
      process.env.MINDBASE_URL = "http://127.0.0.1:19999";
      process.env.MINDBASE_TIMEOUT_MS = "500";
      const unreachableService = new MemoryService();
      process.env.MINDBASE_URL = originalEnv;
      delete process.env.MINDBASE_TIMEOUT_MS;

      const entry: MemoryEntry = {
        content: "test memory",
        metadata: { source: "conversation", tags: ["test"] },
      };

      try {
        await unreachableService.save(entry);
        // Should not reach here
        expect(true).toBe(false);
      } catch (err) {
        expect((err as Error).message).toContain("MindBase");
      }
    });
  });

  describe("search", () => {
    it("returns empty array when MindBase is unreachable", async () => {
      const originalEnv = process.env.MINDBASE_URL;
      process.env.MINDBASE_URL = "http://127.0.0.1:19999";
      process.env.MINDBASE_TIMEOUT_MS = "500";
      const unreachableService = new MemoryService();
      process.env.MINDBASE_URL = originalEnv;
      delete process.env.MINDBASE_TIMEOUT_MS;

      // search degrades gracefully -- returns empty, does not throw
      const results = await unreachableService.search("test query");
      expect(results).toEqual([]);
    });
  });

  describe("delete", () => {
    it("throws a clear error when MindBase is unreachable", async () => {
      const originalEnv = process.env.MINDBASE_URL;
      process.env.MINDBASE_URL = "http://127.0.0.1:19999";
      process.env.MINDBASE_TIMEOUT_MS = "500";
      const unreachableService = new MemoryService();
      process.env.MINDBASE_URL = originalEnv;
      delete process.env.MINDBASE_TIMEOUT_MS;

      try {
        await unreachableService.delete("some-id");
        expect(true).toBe(false);
      } catch (err) {
        expect((err as Error).message).toContain("MindBase");
      }
    });
  });

  describe("listRecent", () => {
    it("returns empty array when MindBase is unreachable", async () => {
      const originalEnv = process.env.MINDBASE_URL;
      process.env.MINDBASE_URL = "http://127.0.0.1:19999";
      process.env.MINDBASE_TIMEOUT_MS = "500";
      const unreachableService = new MemoryService();
      process.env.MINDBASE_URL = originalEnv;
      delete process.env.MINDBASE_TIMEOUT_MS;

      const results = await unreachableService.listRecent(5);
      expect(results).toEqual([]);
    });
  });

  describe("response parsing with mock server", () => {
    // Use Bun.serve to create a temporary mock MindBase
    it("save returns the ID from the response", async () => {
      const server = Bun.serve({
        port: 0,
        fetch(req) {
          const url = new URL(req.url);
          if (req.method === "POST" && url.pathname === "/memories") {
            return new Response(JSON.stringify({ id: "mem-42" }), {
              headers: { "Content-Type": "application/json" },
            });
          }
          return new Response("Not found", { status: 404 });
        },
      });

      try {
        process.env.MINDBASE_URL = `http://localhost:${server.port}`;
        const svc = new MemoryService();

        const id = await svc.save({ content: "hello world" });
        expect(id).toBe("mem-42");
      } finally {
        server.stop();
        delete process.env.MINDBASE_URL;
      }
    });

    it("search parses results correctly", async () => {
      const server = Bun.serve({
        port: 0,
        fetch(req) {
          const url = new URL(req.url);
          if (
            req.method === "POST" &&
            url.pathname === "/memories/search"
          ) {
            return new Response(
              JSON.stringify({
                results: [
                  {
                    id: "r1",
                    content: "first result",
                    score: 0.95,
                    metadata: { source: "conversation" },
                  },
                  {
                    id: "r2",
                    content: "second result",
                    score: 0.8,
                    metadata: {},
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
        process.env.MINDBASE_URL = `http://localhost:${server.port}`;
        const svc = new MemoryService();

        const results = await svc.search("test", 5);
        expect(results).toHaveLength(2);
        expect(results[0].id).toBe("r1");
        expect(results[0].content).toBe("first result");
        expect(results[0].score).toBe(0.95);
        expect(results[1].id).toBe("r2");
      } finally {
        server.stop();
        delete process.env.MINDBASE_URL;
      }
    });

    it("search returns empty array on server error", async () => {
      const server = Bun.serve({
        port: 0,
        fetch() {
          return new Response("Internal error", { status: 500 });
        },
      });

      try {
        process.env.MINDBASE_URL = `http://localhost:${server.port}`;
        const svc = new MemoryService();

        const results = await svc.search("test");
        expect(results).toEqual([]);
      } finally {
        server.stop();
        delete process.env.MINDBASE_URL;
      }
    });

    it("listRecent parses memories correctly", async () => {
      const server = Bun.serve({
        port: 0,
        fetch(req) {
          const url = new URL(req.url);
          if (req.method === "GET" && url.pathname === "/memories") {
            return new Response(
              JSON.stringify({
                memories: [
                  {
                    id: "m1",
                    content: "recent note",
                    metadata: { source: "terminal", tags: ["ssh"] },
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
        process.env.MINDBASE_URL = `http://localhost:${server.port}`;
        const svc = new MemoryService();

        const entries = await svc.listRecent(10);
        expect(entries).toHaveLength(1);
        expect(entries[0].id).toBe("m1");
        expect(entries[0].content).toBe("recent note");
      } finally {
        server.stop();
        delete process.env.MINDBASE_URL;
      }
    });

    it("delete succeeds on 200", async () => {
      const server = Bun.serve({
        port: 0,
        fetch(req) {
          if (req.method === "DELETE") {
            return new Response(null, { status: 204 });
          }
          return new Response("Not found", { status: 404 });
        },
      });

      try {
        process.env.MINDBASE_URL = `http://localhost:${server.port}`;
        const svc = new MemoryService();

        // Should not throw
        await svc.delete("some-id");
      } finally {
        server.stop();
        delete process.env.MINDBASE_URL;
      }
    });

    it("delete treats 404 as success (already deleted)", async () => {
      const server = Bun.serve({
        port: 0,
        fetch() {
          return new Response("Not found", { status: 404 });
        },
      });

      try {
        process.env.MINDBASE_URL = `http://localhost:${server.port}`;
        const svc = new MemoryService();

        // 404 should not throw
        await svc.delete("nonexistent-id");
      } finally {
        server.stop();
        delete process.env.MINDBASE_URL;
      }
    });

    it("isAvailable returns true when healthy", async () => {
      const server = Bun.serve({
        port: 0,
        fetch(req) {
          const url = new URL(req.url);
          if (url.pathname === "/health") {
            return new Response(JSON.stringify({ status: "ok" }), {
              headers: { "Content-Type": "application/json" },
            });
          }
          return new Response("Not found", { status: 404 });
        },
      });

      try {
        process.env.MINDBASE_URL = `http://localhost:${server.port}`;
        const svc = new MemoryService();

        const available = await svc.isAvailable();
        expect(available).toBe(true);
      } finally {
        server.stop();
        delete process.env.MINDBASE_URL;
      }
    });

    it("save throws when response has no ID", async () => {
      const server = Bun.serve({
        port: 0,
        fetch() {
          return new Response(JSON.stringify({}), {
            headers: { "Content-Type": "application/json" },
          });
        },
      });

      try {
        process.env.MINDBASE_URL = `http://localhost:${server.port}`;
        const svc = new MemoryService();

        try {
          await svc.save({ content: "test" });
          expect(true).toBe(false);
        } catch (err) {
          expect((err as Error).message).toContain("no ID");
        }
      } finally {
        server.stop();
        delete process.env.MINDBASE_URL;
      }
    });
  });
});
