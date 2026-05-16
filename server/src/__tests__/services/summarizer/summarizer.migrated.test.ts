import { describe, it, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
import {
  setSummarizerResolver,
  summarizeMessages,
} from "../../../services/summarizer/index.js";

let server: ReturnType<typeof Bun.serve>;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
        await req.json();
        return Response.json({
          choices: [
            {
              message: { content: "summary-fixture" },
              finish_reason: "stop",
            },
          ],
        });
      }
      return new Response("not found", { status: 404 });
    },
  });
});

afterAll(() => {
  server.stop();
  setSummarizerResolver(null);
});

beforeEach(() => {
  _resetProvidersForTesting();
  setSummarizerResolver(null);
});

function freshFs(): {
  dir: string;
  hostsPath: string;
  bindingsPath: string;
  historyPath: string;
} {
  const dir = mkdtempSync(join(tmpdir(), "summarizer-fs-"));
  return {
    dir,
    hostsPath: join(dir, "hosts.json"),
    bindingsPath: join(dir, "bindings.json"),
    historyPath: join(dir, "history.json"),
  };
}

describe("summarizer (migrated to resolver)", () => {
  it("summarizeMessages returns the resolver's summarize output when bound", async () => {
    const { hostsPath, bindingsPath, historyPath, dir } = freshFs();
    try {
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
      bindings.set("summarize", {
        hostId: "h1",
        providerId: "ollama",
        model: "qwen3:8b-q4_K_M",
      });
      const breaker = createBreaker({ now: () => 0 });
      const resolver = createResolver({ hosts, bindings, breaker });
      setSummarizerResolver(resolver);

      const result = await summarizeMessages([
        { role: "user", content: "long conversation text to summarize" },
      ]);
      expect(result).toBe("summary-fixture");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("summarizeMessages returns null when summarize capability is unbound", async () => {
    const { hostsPath, bindingsPath, historyPath, dir } = freshFs();
    try {
      const hosts = createHostStore(hostsPath);
      const bindings = createBindingStore({
        bindingsPath,
        history: createBindingHistory(historyPath),
      });
      const breaker = createBreaker({ now: () => 0 });
      const resolver = createResolver({ hosts, bindings, breaker });
      setSummarizerResolver(resolver);

      const result = await summarizeMessages([
        { role: "user", content: "x" },
      ]);
      expect(result).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("summarizeMessages returns null when no resolver is installed", async () => {
    setSummarizerResolver(null);
    const result = await summarizeMessages([{ role: "user", content: "x" }]);
    expect(result).toBeNull();
  });
});
