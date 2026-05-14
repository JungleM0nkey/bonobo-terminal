import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runEnvBootstrap } from "../../bootstrap/envBootstrap.js";
import { createHostStore } from "../../services/hosts/hostStore.js";
import { createBindingStore } from "../../services/hosts/bindingStore.js";
import { createBindingHistory } from "../../services/hosts/bindingHistory.js";

describe("runEnvBootstrap", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "envboot-")); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function freshStores() {
    const hostsPath = join(dir, "hosts.json");
    const bindingsPath = join(dir, "bindings.json");
    const historyPath = join(dir, "history.json");
    const hosts = createHostStore(hostsPath);
    const history = createBindingHistory(historyPath);
    const bindings = createBindingStore({ bindingsPath, history, now: () => "1" });
    return { hosts, bindings, history };
  }

  it("does nothing when host store is non-empty", () => {
    const { hosts, bindings } = freshStores();
    hosts.upsert({ id: "preexisting", label: "X", hostname: "x", createdAt: "1", services: [] });
    const env = { VISION_OLLAMA_URL: "http://example.com:11434" };
    runEnvBootstrap({ hosts, bindings, env, now: () => "1" });
    expect(hosts.list()).toHaveLength(1);
    expect(hosts.list()[0]!.id).toBe("preexisting");
    expect(bindings.getAll()).toEqual({});
  });

  it("does nothing when no relevant env vars are set", () => {
    const { hosts, bindings } = freshStores();
    runEnvBootstrap({ hosts, bindings, env: {}, now: () => "1" });
    expect(hosts.list()).toHaveLength(0);
    expect(bindings.getAll()).toEqual({});
  });

  it("synthesizes a host from VISION_OLLAMA_URL with vision binding", () => {
    const { hosts, bindings } = freshStores();
    const env = {
      VISION_OLLAMA_URL: "http://nas.example:11434",
      VISION_MODEL: "qwen2.5-vl:7b",
    };
    runEnvBootstrap({ hosts, bindings, env, now: () => "2026-05-13T00:00:00Z" });
    expect(hosts.list()).toHaveLength(1);
    const h = hosts.list()[0]!;
    expect(h.hostname).toBe("nas.example");
    expect(h.bootstrappedFromEnv).toBe(true);
    expect(h.services.find((s) => s.providerId === "ollama")?.port).toBe(11434);
    expect(bindings.get("vision")).toEqual({
      hostId: h.id, providerId: "ollama", model: "qwen2.5-vl:7b",
    });
  });

  it("merges multiple env vars sharing a hostname into one host", () => {
    const { hosts, bindings } = freshStores();
    const env = {
      VISION_OLLAMA_URL: "http://nas.example:11434",
      VISION_MODEL: "qwen2.5-vl:7b",
      RESEARCH_AGENT_MELMBOX_URL: "http://nas.example:11434",
      RESEARCH_AGENT_MELMBOX_MODEL: "qwen3:8b-q4_K_M",
    };
    runEnvBootstrap({ hosts, bindings, env, now: () => "1" });
    expect(hosts.list()).toHaveLength(1);
    expect(bindings.get("vision")?.model).toBe("qwen2.5-vl:7b");
    expect(bindings.get("research")?.model).toBe("qwen3:8b-q4_K_M");
  });

  it("creates a separate localhost host for LOCAL_OLLAMA_URL", () => {
    const { hosts, bindings } = freshStores();
    const env = {
      LOCAL_OLLAMA_URL: "http://localhost:11434",
      LOCAL_SUMMARIZER_MODEL: "granite4:350m",
      RESEARCH_AGENT_URL: "http://localhost:11434",
      RESEARCH_AGENT_MODEL: "qwen3:1.7b",
    };
    runEnvBootstrap({ hosts, bindings, env, now: () => "1" });
    // localhost + one other host? In this test there's only localhost.
    expect(hosts.list().map((h) => h.hostname)).toEqual(["localhost"]);
    expect(bindings.get("summarize.fast")?.model).toBe("granite4:350m");
    expect(bindings.get("research")?.model).toBe("qwen3:1.7b");
  });

  it("handles VISION_OLLAMA_URL without a model fallback gracefully", () => {
    const { hosts, bindings } = freshStores();
    const env = { VISION_OLLAMA_URL: "http://x:11434" };
    runEnvBootstrap({ hosts, bindings, env, now: () => "1" });
    expect(hosts.list()).toHaveLength(1);
    // Without VISION_MODEL set, default to "gemma3:4b" (existing AGENT_DEFS default).
    expect(bindings.get("vision")?.model).toBe("gemma3:4b");
  });

  it("ignores malformed URLs", () => {
    const { hosts, bindings } = freshStores();
    const env = { VISION_OLLAMA_URL: "not a url" };
    runEnvBootstrap({ hosts, bindings, env, now: () => "1" });
    expect(hosts.list()).toHaveLength(0);
  });
});
