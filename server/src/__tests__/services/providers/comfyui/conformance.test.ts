import { describe, beforeAll, afterAll, expect } from "bun:test";
import { comfyuiProvider } from "../../../../services/providers/comfyui/provider.js";
import { runProviderConformance } from "../../../../services/providers/_shared/conformance.js";
import type { ServiceHandle } from "../../../../services/providers/types.js";
import type { VideoGenClient } from "../../../../services/capabilities/contracts.js";

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const path = url.pathname;
      const method = req.method;
      if (method === "GET" && path === "/system_stats") {
        return Response.json({
          system: { os: "test" },
          devices: [{ name: "GPU0" }],
        });
      }
      if (method === "POST" && path === "/prompt") {
        return Response.json({
          prompt_id: "conformance-id",
          number: 1,
          node_errors: {},
        });
      }
      if (method === "GET" && path === "/history/conformance-id") {
        return Response.json({
          "conformance-id": {
            status: { completed: true, status_str: "success", messages: [] },
            outputs: { "9": { videos: [{ filename: "output.mp4" }] } },
          },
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

describe("comfyui provider conformance", () => {
  runProviderConformance(comfyuiProvider, buildHandle, {
    expectProbeOk: true,
    scenarios: [
      {
        capability: "video-gen",
        async exercise(client) {
          const c = client as VideoGenClient;
          const { jobId } = await c.submit({ "1": { class_type: "test" } });
          expect(jobId).toBe("conformance-id");
          const job = await c.getJob(jobId);
          expect(job.status).toBe("completed");
          expect(job.output?.url).toBe("output.mp4");
          expect(job.output?.format).toBe("mp4");
        },
      },
    ],
  });
});
