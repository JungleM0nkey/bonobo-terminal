import { describe, it, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { metubeMediaDownloadClient } from "../../../../../services/providers/metube/clients/mediaDownload.js";
import type { ServiceHandle } from "../../../../../services/providers/types.js";

interface HistoryEntry {
  url: string;
  status?: string;
  filename?: string;
  error?: string;
}

interface FixtureState {
  addResponse: Record<string, unknown>;
  addStatus: number;
  queue: HistoryEntry[];
  done: HistoryEntry[];
  captured: Map<string, unknown>;
}

const state: FixtureState = {
  addResponse: { status: "ok" },
  addStatus: 200,
  queue: [],
  done: [],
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

      if (method === "POST" && path === "/add") {
        return Response.json(state.addResponse, { status: state.addStatus });
      }
      if (method === "GET" && path === "/history") {
        return Response.json({ queue: state.queue, done: state.done });
      }
      return new Response("not found", { status: 404 });
    },
  });
  baseUrl = `http://localhost:${server.port}`;
});
afterAll(() => server.stop());

beforeEach(() => {
  state.addResponse = { status: "ok" };
  state.addStatus = 200;
  state.queue = [];
  state.done = [];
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

describe("metube media-download client: submit", () => {
  it("returns jobId equal to the submitted URL", async () => {
    const client = metubeMediaDownloadClient(buildHandle());
    const result = await client.submit("https://example.com/video.mp4");
    expect(result.jobId).toBe("https://example.com/video.mp4");
  });

  it("forwards quality/format options in the request body", async () => {
    const client = metubeMediaDownloadClient(buildHandle());
    await client.submit("https://example.com/x", { quality: "720", format: "mp4" });
    const body = state.captured.get("POST /add") as Record<string, unknown>;
    expect(body.url).toBe("https://example.com/x");
    expect(body.quality).toBe("720");
    expect(body.format).toBe("mp4");
    expect(body.auto_start).toBe(true);
  });

  it("defaults quality=best and format=any when options are omitted", async () => {
    const client = metubeMediaDownloadClient(buildHandle());
    await client.submit("https://example.com/y");
    const body = state.captured.get("POST /add") as Record<string, unknown>;
    expect(body.quality).toBe("best");
    expect(body.format).toBe("any");
  });

  it("throws when MeTube returns a non-ok status with msg", async () => {
    state.addResponse = { status: "error", msg: "unsupported URL" };
    const client = metubeMediaDownloadClient(buildHandle());
    await expect(client.submit("https://example.com/bad")).rejects.toThrow(/unsupported URL/);
  });
});

describe("metube media-download client: getJob", () => {
  it("returns 'pending' when URL is not in queue or done", async () => {
    const client = metubeMediaDownloadClient(buildHandle());
    const job = await client.getJob("https://example.com/missing");
    expect(job.status).toBe("pending");
    expect(job.id).toBe("https://example.com/missing");
  });

  it("returns 'downloading' when URL is in queue", async () => {
    state.queue = [{ url: "https://example.com/dl", status: "downloading" }];
    const client = metubeMediaDownloadClient(buildHandle());
    const job = await client.getJob("https://example.com/dl");
    expect(job.status).toBe("downloading");
  });

  it("returns 'completed' + filename when done has status=finished", async () => {
    state.done = [
      { url: "https://example.com/done", status: "finished", filename: "done.mp4" },
    ];
    const client = metubeMediaDownloadClient(buildHandle());
    const job = await client.getJob("https://example.com/done");
    expect(job.status).toBe("completed");
    expect(job.filename).toBe("done.mp4");
  });

  it("returns 'failed' + error when done has status=error", async () => {
    state.done = [
      { url: "https://example.com/err", status: "error", error: "boom" },
    ];
    const client = metubeMediaDownloadClient(buildHandle());
    const job = await client.getJob("https://example.com/err");
    expect(job.status).toBe("failed");
    expect(job.error).toBe("boom");
  });
});
