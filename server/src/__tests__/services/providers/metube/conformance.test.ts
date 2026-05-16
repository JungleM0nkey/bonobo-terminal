import { describe, beforeAll, afterAll, expect } from "bun:test";
import { metubeProvider } from "../../../../services/providers/metube/provider.js";
import { runProviderConformance } from "../../../../services/providers/_shared/conformance.js";
import type { ServiceHandle } from "../../../../services/providers/types.js";
import type { MediaDownloadClient } from "../../../../services/capabilities/contracts.js";

interface HistoryEntry {
  url: string;
  status?: string;
  filename?: string;
  error?: string;
}

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;
const queue: HistoryEntry[] = [];
const done: HistoryEntry[] = [];

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const path = url.pathname;
      const method = req.method;
      if (method === "POST" && path === "/add") {
        const body = (await req.json().catch(() => ({}))) as { url?: string };
        if (typeof body.url === "string") {
          // Land the submission in `done` so the conformance scenario can poll
          // it through the contract's full lifecycle in one shot.
          done.push({ url: body.url, status: "finished", filename: "out.mp4" });
        }
        return Response.json({ status: "ok" });
      }
      if (method === "GET" && path === "/history") {
        return Response.json({ queue, done });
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

describe("metube provider conformance", () => {
  runProviderConformance(metubeProvider, buildHandle, {
    expectProbeOk: true,
    scenarios: [
      {
        capability: "media-download",
        async exercise(client) {
          const c = client as MediaDownloadClient;
          const url = "https://example.com/conformance.mp4";
          const submitted = await c.submit(url, { quality: "best", format: "mp4" });
          expect(submitted.jobId).toBe(url);

          const job = await c.getJob(submitted.jobId);
          expect(job.id).toBe(url);
          expect(job.status).toBe("completed");
          expect(job.filename).toBe("out.mp4");
        },
      },
    ],
  });
});
