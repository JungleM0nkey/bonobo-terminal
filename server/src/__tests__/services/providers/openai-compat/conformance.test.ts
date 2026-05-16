import { describe, beforeAll, afterAll, expect } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openaiCompatProvider } from "../../../../services/providers/openai-compat/provider.js";
import { runProviderConformance } from "../../../../services/providers/_shared/conformance.js";
import type { ServiceHandle } from "../../../../services/providers/types.js";
import type { VisionClient, ChatClient } from "../../../../services/capabilities/contracts.js";

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;
let dir: string;
let imgPath: string;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/v1/models") {
        return Response.json({ data: [{ id: "fixture-model" }] });
      }
      if (url.pathname === "/v1/chat/completions") {
        return Response.json({
          choices: [{ message: { content: "openai-compat-content" }, finish_reason: "stop" }],
        });
      }
      return new Response("not found", { status: 404 });
    },
  });
  baseUrl = `http://localhost:${server.port}`;
  dir = mkdtempSync(join(tmpdir(), "oai-conf-"));
  imgPath = join(dir, "x.png");
  writeFileSync(imgPath, Buffer.from([0x89, 0x50, 0x4E, 0x47]));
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

describe("openai-compat provider conformance", () => {
  runProviderConformance(openaiCompatProvider, buildHandle, {
    expectProbeOk: true,
    scenarios: [
      {
        capability: "vision",
        model: "fixture-model",
        async exercise(client) {
          const v = client as VisionClient;
          const r = await v.analyze({ imagePath: imgPath, prompt: "?" });
          expect(r).toBe("openai-compat-content");
        },
      },
      {
        capability: "research",
        model: "fixture-model",
        async exercise(client) {
          const c = client as ChatClient;
          const r = await c.chat([{ role: "user", content: "hi" }]);
          expect(r.content).toBe("openai-compat-content");
        },
      },
    ],
  });
});
