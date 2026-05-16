import { describe, it, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { comfyuiVideoGenClient } from "../../../../../services/providers/comfyui/clients/videoGen.js";
import type { ServiceHandle } from "../../../../../services/providers/types.js";

interface FixtureState {
  /** Response payload returned by POST /prompt. */
  submitResponse: Record<string, unknown>;
  /** Status code for POST /prompt. */
  submitStatus: number;
  /** Map of promptId → history entry payload (the value under `[id]` in the response). */
  history: Map<string, Record<string, unknown> | undefined>;
  /** If true, /history/<id> returns 404 instead of an empty object. */
  history404: boolean;
  /** Captured request bodies keyed by `${method} ${path}`. */
  captured: Map<string, unknown>;
}

const state: FixtureState = {
  submitResponse: {},
  submitStatus: 200,
  history: new Map(),
  history404: false,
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

      if (method === "POST" && path === "/prompt") {
        return Response.json(state.submitResponse, { status: state.submitStatus });
      }
      if (method === "GET" && path.startsWith("/history/")) {
        const id = decodeURIComponent(path.slice("/history/".length));
        if (state.history404) {
          return new Response("not found", { status: 404 });
        }
        const entry = state.history.get(id);
        if (entry === undefined) {
          return Response.json({});
        }
        return Response.json({ [id]: entry });
      }
      return new Response("not found", { status: 404 });
    },
  });
  baseUrl = `http://localhost:${server.port}`;
});
afterAll(() => server.stop());

beforeEach(() => {
  state.submitResponse = {};
  state.submitStatus = 200;
  state.history = new Map();
  state.history404 = false;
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

describe("comfyuiVideoGenClient", () => {
  it("submit returns jobId from prompt_id", async () => {
    state.submitResponse = { prompt_id: "abc123", number: 1, node_errors: {} };
    const client = comfyuiVideoGenClient(buildHandle());
    const result = await client.submit({ "1": { class_type: "TestNode" } });
    expect(result.jobId).toBe("abc123");
    expect(state.captured.get("POST /prompt")).toEqual({
      prompt: { "1": { class_type: "TestNode" } },
    });
  });

  it("submit throws when prompt_id is missing", async () => {
    state.submitResponse = { number: 1 };
    const client = comfyuiVideoGenClient(buildHandle());
    await expect(client.submit({ "1": { class_type: "x" } })).rejects.toThrow(
      /no prompt_id/,
    );
  });

  it("submit throws and includes node_errors when present", async () => {
    state.submitResponse = {
      node_errors: { "1": { errors: [{ type: "value_not_in_list" }] } },
    };
    const client = comfyuiVideoGenClient(buildHandle());
    let caught: Error | undefined;
    try {
      await client.submit({ "1": { class_type: "x" } });
    } catch (err) {
      caught = err as Error;
    }
    expect(caught).toBeDefined();
    expect(caught!.message).toMatch(/no prompt_id/);
    expect(caught!.message).toMatch(/node_errors/);
    expect(caught!.message).toMatch(/value_not_in_list/);
  });

  it("getJob returns queued when prompt_id not in history (empty object)", async () => {
    const client = comfyuiVideoGenClient(buildHandle());
    const job = await client.getJob("missing-id");
    expect(job.id).toBe("missing-id");
    expect(job.status).toBe("queued");
  });

  it("getJob returns running when in history but not completed", async () => {
    state.history.set("run-id", {
      status: { completed: false, status_str: "executing", messages: [] },
    });
    const client = comfyuiVideoGenClient(buildHandle());
    const job = await client.getJob("run-id");
    expect(job.status).toBe("running");
  });

  it("getJob returns completed with output when completed", async () => {
    state.history.set("done-id", {
      status: { completed: true, status_str: "success", messages: [] },
      outputs: {
        "9": {
          videos: [{ filename: "ComfyUI_00001.mp4", subfolder: "", type: "output" }],
        },
      },
    });
    const client = comfyuiVideoGenClient(buildHandle());
    const job = await client.getJob("done-id");
    expect(job.status).toBe("completed");
    expect(job.output?.url).toBe("ComfyUI_00001.mp4");
    expect(job.output?.format).toBe("mp4");
  });

  it("getJob returns failed when status_str is error", async () => {
    state.history.set("err-id", {
      status: { completed: false, status_str: "error", messages: [] },
    });
    const client = comfyuiVideoGenClient(buildHandle());
    const job = await client.getJob("err-id");
    expect(job.status).toBe("failed");
    expect(job.error).toBe("ComfyUI reported error");
  });

  it("getJob handles 404 from /history (returns queued)", async () => {
    state.history404 = true;
    const client = comfyuiVideoGenClient(buildHandle());
    const job = await client.getJob("any-id");
    expect(job.status).toBe("queued");
    expect(job.id).toBe("any-id");
  });
});
