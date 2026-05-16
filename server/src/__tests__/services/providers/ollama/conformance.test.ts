import { describe, beforeAll, afterAll, expect } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ollamaProvider } from "../../../../services/providers/ollama/provider.js";
import { runProviderConformance } from "../../../../services/providers/_shared/conformance.js";
import type { ServiceHandle } from "../../../../services/providers/types.js";
import type { VisionClient, SummarizeClient, EmbedClient, ChatClient } from "../../../../services/capabilities/contracts.js";

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;
let dir: string;
let imgPath: string;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/api/tags") {
        return Response.json({ models: [{ name: "fixture-model" }] });
      }
      if (url.pathname === "/v1/chat/completions" && req.method === "POST") {
        return Response.json({
          choices: [{ message: { content: "fixture-content" }, finish_reason: "stop" }],
        });
      }
      if (url.pathname === "/v1/embeddings" && req.method === "POST") {
        return Response.json({ data: [{ embedding: [1, 2, 3] }] });
      }
      return new Response("not found", { status: 404 });
    },
  });
  baseUrl = `http://localhost:${server.port}`;
  dir = mkdtempSync(join(tmpdir(), "conf-"));
  imgPath = join(dir, "x.png");
  writeFileSync(imgPath, Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]));
});
afterAll(() => {
  server.stop();
  rmSync(dir, { recursive: true, force: true });
});

function buildHandle(): ServiceHandle {
  return {
    hostId: "h", hostname: "localhost", port: server.port ?? 0, auth: null,
    baseUrl,
    getHeaders: () => ({}),
  };
}

describe("ollama provider conformance", () => {
  runProviderConformance(ollamaProvider, buildHandle, {
    expectProbeOk: true,
    scenarios: [
      {
        capability: "vision",
        model: "fixture-model",
        async exercise(client) {
          const v = client as VisionClient;
          const r = await v.analyze({ imagePath: imgPath, prompt: "?" });
          expect(r).toBe("fixture-content");
        },
      },
      {
        capability: "summarize",
        model: "fixture-model",
        async exercise(client) {
          const s = client as SummarizeClient;
          const r = await s.summarize([{ role: "user", content: "..." }]);
          expect(r).toBe("fixture-content");
        },
      },
      {
        capability: "summarize.fast",
        model: "fixture-model",
        async exercise(client) {
          const s = client as SummarizeClient;
          const r = await s.summarize([{ role: "user", content: "..." }]);
          expect(r).toBe("fixture-content");
        },
      },
      {
        capability: "embed",
        model: "fixture-model",
        async exercise(client) {
          const e = client as EmbedClient;
          const r = await e.embed("hello");
          expect(r.dim).toBe(3);
        },
      },
      {
        capability: "research",
        model: "fixture-model",
        async exercise(client) {
          const c = client as ChatClient;
          const r = await c.chat([{ role: "user", content: "hi" }]);
          expect(r.content).toBe("fixture-content");
          expect(r.finishReason).toBe("stop");
        },
      },
    ],
  });
});
