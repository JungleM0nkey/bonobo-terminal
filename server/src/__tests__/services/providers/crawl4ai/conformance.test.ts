import { describe, beforeAll, afterAll, expect } from "bun:test";
import { crawl4aiProvider } from "../../../../services/providers/crawl4ai/provider.js";
import { runProviderConformance } from "../../../../services/providers/_shared/conformance.js";
import type { ServiceHandle } from "../../../../services/providers/types.js";
import type { WebFetchClient } from "../../../../services/capabilities/contracts.js";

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
        return Response.json({ status: "ok" });
      }
      if (method === "POST" && path === "/md") {
        return Response.json({
          markdown: "# Example\nhello",
          title: "Example",
          html: "<h1>Example</h1>",
        });
      }
      if (method === "POST" && path === "/crawl") {
        return Response.json({
          pages: [
            { url: "https://example.com/a", markdown: "page a", title: "A" },
            { url: "https://example.com/b", markdown: "page b", title: "B" },
          ],
        });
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

describe("crawl4ai provider conformance", () => {
  runProviderConformance(crawl4aiProvider, buildHandle, {
    expectProbeOk: true,
    scenarios: [
      {
        capability: "web-fetch",
        async exercise(client) {
          const c = client as WebFetchClient;
          const single = await c.fetch("https://example.com/");
          expect(single.markdown).toBe("# Example\nhello");
          expect(single.title).toBe("Example");

          const crawled = await c.crawl("https://example.com/", {
            depth: 2,
            maxPages: 10,
          });
          expect(crawled).toHaveLength(2);
          expect(crawled[0]!.url).toBe("https://example.com/a");
          expect(crawled[1]!.markdown).toBe("page b");
        },
      },
    ],
  });
});
