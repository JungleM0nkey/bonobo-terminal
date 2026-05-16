/**
 * researchAgentService — capability-resolver migration tests.
 *
 * Asserts the per-round LLM call goes through the resolver's ChatClient.
 * With the current `ChatClient` contract (no structured tool_calls), the
 * inner loop exits after round 1 with the model's prose. These tests cover
 * that path plus the unbound / no-resolver graceful-degrade cases.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, mock } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Stub the toolExecutor module BEFORE researchAgentService is imported. The
 *  research-agent lazy-imports it from inside its loop to execute inner tool
 *  calls; we replace the executeTool implementation with a recorder so the
 *  test doesn't pull in ptyManager → bun-pty (which is not resolvable in this
 *  worktree without a full install). */
type ExecuteToolStubResult = { toolCallId: string; content: string; status: string };
type ExecuteToolStub = (
  convId: string,
  toolCall: { id: string; name: string; arguments: Record<string, unknown> },
) => Promise<ExecuteToolStubResult>;
const executeToolCalls: Array<{ convId: string; name: string; args: Record<string, unknown> }> = [];
let executeToolImpl: ExecuteToolStub = async (_convId, tc) => ({
  toolCallId: tc.id,
  content: `stub result for ${tc.name}`,
  status: "ok",
});
mock.module("../../../services/tools/toolExecutor.js", () => ({
  executeTool: async (
    convId: string,
    toolCall: { id: string; name: string; arguments: Record<string, unknown> },
  ): Promise<ExecuteToolStubResult> => {
    executeToolCalls.push({
      convId,
      name: toolCall.name,
      args: toolCall.arguments,
    });
    return executeToolImpl(convId, toolCall);
  },
  registerTool: () => undefined,
}));

import {
  researchAgent,
  setResearchResolver,
  isResearchAgentAvailable,
  getResearchAgentModel,
} from "../../../services/agents/researchAgentService.js";
import { createResolver } from "../../../services/capabilities/resolver.js";
import { createBreaker } from "../../../services/capabilities/breaker.js";
import { createHostStore } from "../../../services/hosts/hostStore.js";
import { createBindingStore } from "../../../services/hosts/bindingStore.js";
import { createBindingHistory } from "../../../services/hosts/bindingHistory.js";
import {
  _resetProvidersForTesting,
  registerProvider,
} from "../../../services/providers/registry.js";
import { ollamaProvider } from "../../../services/providers/ollama/provider.js";

let server: ReturnType<typeof Bun.serve>;
let responseContent = "Findings: example.com mentions widgets [Source: https://example.com]";
let requestCount = 0;
let lastRequestBody: { messages?: Array<{ role: string; content: string }>; model?: string; temperature?: number; max_tokens?: number } | null = null;
/** Optional per-request response queue. When non-empty, each chat request
 *  pops the next response from the front; falls back to `responseContent`
 *  when the queue is drained. */
let responseQueue: unknown[] = [];

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
        requestCount++;
        lastRequestBody = (await req.json()) as typeof lastRequestBody;
        if (responseQueue.length > 0) {
          return Response.json(responseQueue.shift());
        }
        return Response.json({
          choices: [
            { message: { content: responseContent }, finish_reason: "stop" },
          ],
        });
      }
      return new Response("not found", { status: 404 });
    },
  });
});

afterAll(() => {
  server.stop();
  setResearchResolver(null);
});

beforeEach(() => {
  responseContent = "Findings: example.com mentions widgets [Source: https://example.com]";
  requestCount = 0;
  lastRequestBody = null;
  responseQueue = [];
  _resetProvidersForTesting();
  setResearchResolver(null);
});

function freshFs(): {
  dir: string;
  hostsPath: string;
  bindingsPath: string;
  historyPath: string;
} {
  const dir = mkdtempSync(join(tmpdir(), "research-agent-fs-"));
  return {
    dir,
    hostsPath: join(dir, "hosts.json"),
    bindingsPath: join(dir, "bindings.json"),
    historyPath: join(dir, "history.json"),
  };
}

function installBoundResolver(): { dir: string } {
  const { dir, hostsPath, bindingsPath, historyPath } = freshFs();
  registerProvider(ollamaProvider);
  const hosts = createHostStore(hostsPath);
  hosts.upsert({
    id: "h1",
    label: "fixture",
    hostname: "localhost",
    createdAt: "1",
    services: [
      { providerId: "ollama", port: server.port ?? 0, enabled: true, auth: null },
    ],
  });
  const bindings = createBindingStore({
    bindingsPath,
    history: createBindingHistory(historyPath),
  });
  bindings.set("research", {
    hostId: "h1",
    providerId: "ollama",
    model: "qwen3:1.7b",
  });
  const breaker = createBreaker({ now: () => 0 });
  const resolver = createResolver({ hosts, bindings, breaker });
  setResearchResolver(resolver);
  return { dir };
}

describe("researchAgentService (migrated to resolver)", () => {
  it("returns prose findings when research is bound (single-round path)", async () => {
    const { dir } = installBoundResolver();
    try {
      const result = await researchAgent.research("widgets", "quick", "conv-1");
      expect(result).not.toBeNull();
      expect(result!.findings).toContain("example.com");
      expect(result!.findings).toContain("widgets");
      expect(result!.rounds).toBe(1);
      expect(result!.toolCallCount).toBe(0);
      expect(result!.model).toBe("qwen3:1.7b");
      // One round = one chat call.
      expect(requestCount).toBe(1);
      // Body went through the ollama ChatClient: model + messages forwarded.
      expect(lastRequestBody?.model).toBe("qwen3:1.7b");
      expect(Array.isArray(lastRequestBody?.messages)).toBe(true);
      expect(lastRequestBody?.messages?.[0]?.role).toBe("system");
      expect(lastRequestBody?.messages?.[1]?.role).toBe("user");
      expect(lastRequestBody?.messages?.[1]?.content).toBe("widgets");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns null when research capability is unbound", async () => {
    const { hostsPath, bindingsPath, historyPath, dir } = freshFs();
    try {
      const hosts = createHostStore(hostsPath);
      const bindings = createBindingStore({
        bindingsPath,
        history: createBindingHistory(historyPath),
      });
      const breaker = createBreaker({ now: () => 0 });
      const resolver = createResolver({ hosts, bindings, breaker });
      setResearchResolver(resolver);

      const result = await researchAgent.research("anything", "quick", "conv-1");
      expect(result).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns null when no resolver is installed", async () => {
    setResearchResolver(null);
    const result = await researchAgent.research("anything", "quick", "conv-1");
    expect(result).toBeNull();
  });

  it("emits progress events via onProgress callback", async () => {
    const { dir } = installBoundResolver();
    const progressMessages: string[] = [];
    const onProgress = (status: string) => progressMessages.push(status);
    try {
      await researchAgent.research("widgets", "standard", "conv-1", onProgress);
      expect(progressMessages.length).toBeGreaterThan(0);
      expect(progressMessages[0]).toContain("Research agent");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fires onHeartbeat to keep the parent model's health monitor alive", async () => {
    const { dir } = installBoundResolver();
    let beats = 0;
    try {
      await researchAgent.research(
        "widgets",
        "quick",
        "conv-1",
        undefined,
        undefined,
        () => beats++,
      );
      expect(beats).toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("respects abort signal (no hang, returns null or partial)", async () => {
    const { dir } = installBoundResolver();
    const controller = new AbortController();
    controller.abort();
    try {
      const result = await researchAgent.research(
        "widgets",
        "quick",
        "conv-1",
        undefined,
        controller.signal,
      );
      // Either null (signal observed before/during fetch) or the loop short-
      // circuited before round 1 — both are acceptable non-hang outcomes.
      // The contract we assert is: it returns within the test timeout.
      expect(result === null || typeof result === "object").toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("isResearchAgentAvailable() reflects binding state", async () => {
    setResearchResolver(null);
    expect(await isResearchAgentAvailable()).toBe(false);
    const { dir } = installBoundResolver();
    try {
      // Bound + provider exists → status is "online" by default (no probe).
      expect(await isResearchAgentAvailable()).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("drives a multi-round loop when the inner LLM returns tool_calls", async () => {
    const { dir } = installBoundResolver();
    // Override the stubbed executeTool to return a deterministic snippet.
    // The loop is expected to fire it on round 1 then proceed to round 2
    // where the LLM returns prose.
    executeToolCalls.length = 0;
    executeToolImpl = async (_convId, tc) => ({
      toolCallId: tc.id,
      content: "1. Example Widgets — https://example.com — snippet about widgets",
      status: "ok",
    });

    // Round 1: model asks to call internet_search.
    // Round 2: model returns final prose findings (no tool_calls).
    responseQueue = [
      {
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: "call_1",
                  type: "function",
                  function: {
                    name: "internet_search",
                    arguments: '{"query":"widgets"}',
                  },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
      },
      {
        choices: [
          {
            message: {
              content:
                "Final findings: widgets are documented at example.com [Source: https://example.com].",
            },
            finish_reason: "stop",
          },
        ],
      },
    ];

    try {
      const result = await researchAgent.research("widgets", "quick", "conv-multi");
      expect(result).not.toBeNull();
      expect(result!.rounds).toBe(2);
      expect(result!.toolCallCount).toBe(1);
      expect(result!.findings).toContain("Final findings");
      expect(result!.findings).toContain("example.com");
      // Two chat calls — one per round.
      expect(requestCount).toBe(2);
      // Tool was invoked with the model's parsed args.
      expect(executeToolCalls).toHaveLength(1);
      expect(executeToolCalls[0]?.name).toBe("internet_search");
      expect(executeToolCalls[0]?.args.query).toBe("widgets");
      expect(executeToolCalls[0]?.convId).toBe("conv-multi");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("getResearchAgentModel() surfaces the bound model id", async () => {
    setResearchResolver(null);
    expect(getResearchAgentModel()).toBe("(unbound)");
    const { dir } = installBoundResolver();
    try {
      expect(getResearchAgentModel()).toBe("qwen3:1.7b");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
