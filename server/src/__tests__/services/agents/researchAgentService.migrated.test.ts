/**
 * researchAgentService — capability-resolver migration tests.
 *
 * Asserts the per-round LLM call goes through the resolver's ChatClient.
 * With the current `ChatClient` contract (no structured tool_calls), the
 * inner loop exits after round 1 with the model's prose. These tests cover
 * that path plus the unbound / no-resolver graceful-degrade cases.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
        requestCount++;
        lastRequestBody = (await req.json()) as typeof lastRequestBody;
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
      { providerId: "ollama", port: server.port, enabled: true, auth: null },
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
