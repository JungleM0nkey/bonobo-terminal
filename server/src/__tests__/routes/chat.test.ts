/**
 * Unit tests for chat route validation and system prompt builder.
 *
 * Section 1: Chat input validation via mini Hono app (follows e2e.test.ts pattern).
 * Section 2: Direct buildSystemPrompt() function tests.
 */
import { describe, it, expect, beforeAll, afterAll } from "bun:test";

// Register all tool implementations so selectTools works
import "../../tools/index.js";

// --- Auth setup (same pattern as e2e.test.ts) ---
import { initAuth, validateToken, extractBearerToken } from "../../services/auth.js";

let authToken: string;

beforeAll(() => {
  process.env.TA_AUTH_TOKEN = "test-chat-validation-token";
  authToken = initAuth();
});

afterAll(() => {
  delete process.env.TA_AUTH_TOKEN;
});

// --- Mini Hono app with auth + chatRoutes ---
import { Hono } from "hono";
import { chatRoutes } from "../../routes/chat/chat.js";

const app = new Hono();

app.use("/api/*", async (c, next) => {
  const token = extractBearerToken(c.req.header("Authorization"));
  if (!validateToken(token)) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  await next();
});

app.route("/api", chatRoutes);

function authHeaders(): Record<string, string> {
  return {
    Authorization: `Bearer ${authToken}`,
    "Content-Type": "application/json",
  };
}

// ---------------------------------------------------------------------------
// Section 1: Chat Input Validation
// ---------------------------------------------------------------------------

describe("Chat Input Validation", () => {
  it("rejects empty message with 400", async () => {
    const res = await app.request("/api/chat", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        message: "",
        conversationId: "val-conv-1",
      }),
    });
    expect(res.status).toBe(400);
    const body = await res.json() as Record<string, unknown>;
    expect(body.error).toBeDefined();
  });

  it("rejects missing conversationId with 400", async () => {
    const res = await app.request("/api/chat", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        message: "hello",
      }),
    });
    expect(res.status).toBe(400);
    const body = await res.json() as Record<string, unknown>;
    expect(body.error).toBeDefined();
  });

  it("rejects invalid JSON body with 400", async () => {
    const res = await app.request("/api/chat", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${authToken}`,
        "Content-Type": "application/json",
      },
      body: "this is not json {{{",
    });
    expect(res.status).toBe(400);
    const body = await res.json() as Record<string, unknown>;
    expect(body.error).toBe("Invalid JSON body");
  });

  it("accepts valid sampling params (temperature, top_p, min_p, repeat_penalty, seed)", async () => {
    const res = await app.request("/api/chat", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        message: "test sampling params",
        conversationId: "val-conv-sampling",
        temperature: 0.5,
        top_p: 0.9,
        min_p: 0.1,
        repeat_penalty: 1.1,
        seed: 42,
      }),
    });
    // Valid request passes Zod validation. May still return 400 from the readiness
    // gate when llama-server isn't running (test env) — that's not a validation error.
    if (res.status === 400) {
      const body = await res.json() as Record<string, unknown>;
      expect(body.error).toMatch(/Model is|API key/);
    } else {
      expect(res.status).not.toBe(400);
    }
  });

  it("rejects out-of-range temperature (5.0) with 400", async () => {
    const res = await app.request("/api/chat", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        message: "test temp",
        conversationId: "val-conv-temp",
        temperature: 5.0,
      }),
    });
    expect(res.status).toBe(400);
    const body = await res.json() as Record<string, unknown>;
    expect(body.error).toBeDefined();
  });

  it("rejects out-of-range top_p (2.0) with 400", async () => {
    const res = await app.request("/api/chat", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        message: "test top_p",
        conversationId: "val-conv-topp",
        top_p: 2.0,
      }),
    });
    expect(res.status).toBe(400);
    const body = await res.json() as Record<string, unknown>;
    expect(body.error).toBeDefined();
  });

  it("rejects invalid seed type (string 'abc') with 400", async () => {
    const res = await app.request("/api/chat", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        message: "test seed",
        conversationId: "val-conv-seed",
        seed: "abc",
      }),
    });
    expect(res.status).toBe(400);
    const body = await res.json() as Record<string, unknown>;
    expect(body.error).toBeDefined();
  });

  it("rejects non-integer seed (1.5) with 400", async () => {
    const res = await app.request("/api/chat", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        message: "test seed float",
        conversationId: "val-conv-seed-float",
        seed: 1.5,
      }),
    });
    expect(res.status).toBe(400);
    const body = await res.json() as Record<string, unknown>;
    expect(body.error).toBeDefined();
  });

  it("rejects negative repeat_penalty with 400", async () => {
    const res = await app.request("/api/chat", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        message: "test repeat penalty",
        conversationId: "val-conv-rp",
        repeat_penalty: -1,
      }),
    });
    expect(res.status).toBe(400);
    const body = await res.json() as Record<string, unknown>;
    expect(body.error).toBeDefined();
  });

  it("accepts top_k and presence_penalty sampling params", async () => {
    const res = await app.request("/api/chat", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        message: "test new sampling params",
        conversationId: "val-conv-new-sampling",
        top_k: 20,
        presence_penalty: 1.5,
      }),
    });
    if (res.status === 400) {
      const body = await res.json() as Record<string, unknown>;
      expect(body.error).toMatch(/Model is|API key/);
    } else {
      expect(res.status).not.toBe(400);
    }
  });

  it("rejects out-of-range top_k (-1) with 400", async () => {
    const res = await app.request("/api/chat", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        message: "test top_k",
        conversationId: "val-conv-topk",
        top_k: -1,
      }),
    });
    expect(res.status).toBe(400);
  });

  it("rejects out-of-range presence_penalty (5.0) with 400", async () => {
    const res = await app.request("/api/chat", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        message: "test presence",
        conversationId: "val-conv-presence",
        presence_penalty: 5.0,
      }),
    });
    expect(res.status).toBe(400);
  });

  it("accepts planMode: true without validation error", async () => {
    const res = await app.request("/api/chat", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        message: "plan this project",
        conversationId: "val-conv-planmode-true",
        planMode: true,
      }),
    });
    // Valid request passes Zod validation. May still return 400 from the readiness
    // gate when llama-server isn't running (test env) — that's not a validation error.
    if (res.status === 400) {
      const body = await res.json() as Record<string, unknown>;
      expect(body.error).toMatch(/Model is|API key/);
    } else {
      expect(res.status).not.toBe(400);
    }
  });

  it("accepts planMode: false without validation error", async () => {
    const res = await app.request("/api/chat", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        message: "just chat normally",
        conversationId: "val-conv-planmode-false",
        planMode: false,
      }),
    });
    if (res.status === 400) {
      const body = await res.json() as Record<string, unknown>;
      expect(body.error).toMatch(/Model is|API key/);
    } else {
      expect(res.status).not.toBe(400);
    }
  });

  it("rejects planMode: \"yes\" (non-boolean) with 400", async () => {
    const res = await app.request("/api/chat", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        message: "plan this",
        conversationId: "val-conv-planmode-string",
        planMode: "yes",
      }),
    });
    expect(res.status).toBe(400);
    const body = await res.json() as Record<string, unknown>;
    expect(body.error).toBeDefined();
  });

  it("accepts valid message with history array", async () => {
    const res = await app.request("/api/chat", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        message: "follow up question",
        conversationId: "val-conv-history",
        history: [
          { role: "user", content: "first message" },
          { role: "assistant", content: "first reply" },
        ],
      }),
    });
    // Valid request passes Zod validation. May still return 400 from readiness gate
    // when llama-server isn't running (test env).
    if (res.status === 400) {
      const body = await res.json() as Record<string, unknown>;
      expect(body.error).toMatch(/Model is|API key/);
    } else {
      expect(res.status).not.toBe(400);
    }
  });
});

// ---------------------------------------------------------------------------
// Section 2: System Prompt Tests
// ---------------------------------------------------------------------------

import { buildSystemPrompt } from "../../services/systemPrompt.js";
import type { ToolDefinition } from "../../types/index.js";

const sampleTools: ToolDefinition[] = [
  {
    name: "exec_command",
    description: "Execute a shell command",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "The command to run" },
      },
      required: ["command"],
    },
    riskTier: "execute",
  },
  {
    name: "read_file",
    description: "Read a file from disk",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path" },
      },
      required: ["path"],
    },
    riskTier: "read",
  },
];

describe("System Prompt: nativeToolCalling=true", () => {
  const prompt = buildSystemPrompt({
    cwd: "/home/user/project",
    tools: sampleTools,
    nativeToolCalling: true,
  });

  it("should NOT contain <tools> block", () => {
    expect(prompt).not.toContain("<tools>");
  });

  it("should NOT contain <tool_call> format instructions", () => {
    expect(prompt).not.toContain("<tool_call>");
  });

  it("should contain '## Tool Guidelines'", () => {
    expect(prompt).toContain("## Tool Guidelines");
  });
});

describe("System Prompt: nativeToolCalling=false", () => {
  const prompt = buildSystemPrompt({
    cwd: "/home/user/project",
    tools: sampleTools,
    nativeToolCalling: false,
  });

  it("should contain <tools> block with tool definitions", () => {
    expect(prompt).toContain("<tools>");
    expect(prompt).toContain("exec_command");
    expect(prompt).toContain("read_file");
  });

  it("should contain XML format instructions (<tool_call>)", () => {
    expect(prompt).toContain("<tool_call>");
    expect(prompt).toContain("<function=");
    expect(prompt).toContain("<parameter=");
  });
});

describe("System Prompt: dynamic content", () => {
  it("should include working directory from opts.cwd", () => {
    const prompt = buildSystemPrompt({
      cwd: "/tmp/my-special-dir",
      tools: sampleTools,
      nativeToolCalling: true,
    });
    expect(prompt).toContain("Working directory: /tmp/my-special-dir");
  });

  it("should include model name from opts.model", () => {
    const prompt = buildSystemPrompt({
      cwd: "/home/user",
      tools: sampleTools,
      model: "qwen3.5-32b",
      nativeToolCalling: true,
    });
    expect(prompt).toContain("Model: qwen3.5-32b");
  });

  it("should show 'default' when model is not provided", () => {
    const prompt = buildSystemPrompt({
      cwd: "/home/user",
      tools: sampleTools,
      nativeToolCalling: true,
    });
    expect(prompt).toContain("Model: default");
  });

  it("should include repomap when provided", () => {
    const prompt = buildSystemPrompt({
      cwd: "/home/user",
      tools: sampleTools,
      repomap: "src/index.ts\nsrc/utils.ts\npackage.json",
      nativeToolCalling: true,
    });
    expect(prompt).toContain("## Codebase Structure");
    expect(prompt).toContain("src/index.ts");
    expect(prompt).toContain("src/utils.ts");
  });

  it("should NOT include repomap section when not provided", () => {
    const prompt = buildSystemPrompt({
      cwd: "/home/user",
      tools: sampleTools,
      nativeToolCalling: true,
    });
    expect(prompt).not.toContain("## Codebase Structure");
  });

  it("should include sessionState when provided", () => {
    const sessionState = "## Session Memory\n- User prefers verbose output";
    const prompt = buildSystemPrompt({
      cwd: "/home/user",
      tools: sampleTools,
      sessionState,
      nativeToolCalling: true,
    });
    expect(prompt).toContain("## Session Memory");
    expect(prompt).toContain("User prefers verbose output");
  });

  it("should NOT include sessionState content when not provided", () => {
    const prompt = buildSystemPrompt({
      cwd: "/home/user",
      tools: sampleTools,
      nativeToolCalling: true,
    });
    expect(prompt).not.toContain("## Session Memory");
  });
});
