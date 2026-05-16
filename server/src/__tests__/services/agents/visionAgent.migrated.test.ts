import { describe, it, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  visionAgent,
  setVisionResolver,
} from "../../../services/agents/visionAgent.js";
import { createResolver } from "../../../services/capabilities/resolver.js";
import { createBreaker } from "../../../services/capabilities/breaker.js";
import { createHostStore } from "../../../services/hosts/hostStore.js";
import { createBindingHistory } from "../../../services/hosts/bindingHistory.js";
import { createBindingStore } from "../../../services/hosts/bindingStore.js";
import {
  _resetProvidersForTesting,
  registerProvider,
} from "../../../services/providers/registry.js";
import { ollamaProvider } from "../../../services/providers/ollama/provider.js";

let server: ReturnType<typeof Bun.serve>;
let responseContent = "a small red square";
let tmpDir: string;
let imgPath: string;

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
        await req.json();
        return Response.json({
          choices: [
            { message: { content: responseContent }, finish_reason: "stop" },
          ],
        });
      }
      return new Response("not found", { status: 404 });
    },
  });
  tmpDir = mkdtempSync(join(tmpdir(), "vision-agent-migrated-"));
  imgPath = join(tmpDir, "tiny.png");
  writeFileSync(imgPath, PNG_BYTES);
});

afterAll(() => {
  server.stop();
  rmSync(tmpDir, { recursive: true, force: true });
  setVisionResolver(null);
});

beforeEach(() => {
  responseContent = "a small red square";
  _resetProvidersForTesting();
  setVisionResolver(null);
});

function freshFs(): { dir: string; hostsPath: string; bindingsPath: string; historyPath: string } {
  const dir = mkdtempSync(join(tmpdir(), "vision-agent-fs-"));
  return {
    dir,
    hostsPath: join(dir, "hosts.json"),
    bindingsPath: join(dir, "bindings.json"),
    historyPath: join(dir, "history.json"),
  };
}

describe("visionAgent (migrated to resolver)", () => {
  it("returns the client's content when vision is bound", async () => {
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
      bindings.set("vision", {
        hostId: "h1",
        providerId: "ollama",
        model: "gemma3:4b",
      });
      const breaker = createBreaker({ now: () => 0 });
      const resolver = createResolver({ hosts, bindings, breaker });
      setVisionResolver(resolver);

      const result = await visionAgent.analyzeImage(imgPath, "What is this?", 256);
      expect(result).toBe("a small red square");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns null when vision is unbound", async () => {
    const { hostsPath, bindingsPath, historyPath, dir } = freshFs();
    try {
      const hosts = createHostStore(hostsPath);
      const bindings = createBindingStore({
        bindingsPath,
        history: createBindingHistory(historyPath),
      });
      const breaker = createBreaker({ now: () => 0 });
      const resolver = createResolver({ hosts, bindings, breaker });
      setVisionResolver(resolver);

      const result = await visionAgent.analyzeImage(imgPath, "What is this?");
      expect(result).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns null when no resolver is installed", async () => {
    setVisionResolver(null);
    const result = await visionAgent.analyzeImage(imgPath, "What is this?");
    expect(result).toBeNull();
  });
});
