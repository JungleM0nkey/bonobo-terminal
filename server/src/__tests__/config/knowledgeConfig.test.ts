/**
 * Tests for server/src/config/knowledgeConfig.ts.
 *
 * Covers the layering rule (file > env > built-in default) and rejection of
 * malformed JSON. Bun has no `vi.mock`-style module mocking, so we exercise
 * the resolver via the exported `resolveKnowledgeConfig` helper for unit-level
 * coverage and exercise the disk path with a `tmp/` fixture for integration
 * coverage.
 *
 * Phase C+1 (2026-05-14): URL defaults now resolve via the capabilities
 * runtime (`resolveCapabilityBaseUrl`) instead of `MELMBOX_HOST`. The
 * default tests below run with no runtime installed → URLs are empty
 * strings; the env layer still takes precedence as before.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";

import { resolveKnowledgeConfig } from "../../config/knowledgeConfig.js";
import {
  _setCapabilitiesRuntimeForTesting,
  type CapabilitiesRuntime,
} from "../../bootstrap/initCapabilities.js";
import { createResolver } from "../../services/capabilities/resolver.js";
import { createBreaker } from "../../services/capabilities/breaker.js";
import { createHostStore } from "../../services/hosts/hostStore.js";
import { createBindingHistory } from "../../services/hosts/bindingHistory.js";
import { createBindingStore } from "../../services/hosts/bindingStore.js";

describe("resolveKnowledgeConfig — built-in defaults", () => {
  test("returns empty URLs when no file + no env + no capability runtime", () => {
    // With no runtime, no env, no file overrides — URL defaults are empty.
    // Consumers' isAvailable() will degrade gracefully.
    _setCapabilitiesRuntimeForTesting(null);
    const cfg = resolveKnowledgeConfig({}, {});
    expect(cfg.vectorStore.url).toBe("");
    expect(cfg.vectorStore.collection).toBe("memories");
    expect(cfg.vectorStore.timeoutMs).toBe(5000);
    expect(cfg.embeddings.baseUrl).toBe("");
    expect(cfg.embeddings.model).toBe("argus-ai/pplx-embed-v1-0.6b:q8_0");
    expect(cfg.embeddings.dimensions).toBe(1024);
    expect(cfg.embeddings.cacheSize).toBe(500);
  });

  describe("with bound capabilities", () => {
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), "kc-default-"));
      const hosts = createHostStore(join(dir, "hosts.json"));
      hosts.upsert({
        id: "h1",
        label: "fixture",
        hostname: "fixturehost",
        createdAt: "1",
        services: [
          { providerId: "qdrant", port: 6333, enabled: true, auth: null },
          { providerId: "ollama", port: 11434, enabled: true, auth: null },
        ],
      });
      const bindings = createBindingStore({
        bindingsPath: join(dir, "bindings.json"),
        history: createBindingHistory(join(dir, "history.json")),
      });
      bindings.set("vector-store", { hostId: "h1", providerId: "qdrant" });
      bindings.set("embed", { hostId: "h1", providerId: "ollama" });
      const breaker = createBreaker({ now: () => 0 });
      const resolver = createResolver({ hosts, bindings, breaker });
      const runtime: CapabilitiesRuntime = {
        resolver, hosts, bindings,
        hostHealthEmitter: new EventEmitter(),
        circuitStateEmitter: new EventEmitter(),
        monitor: null,
      };
      _setCapabilitiesRuntimeForTesting(runtime);
    });

    afterEach(() => {
      _setCapabilitiesRuntimeForTesting(null);
      rmSync(dir, { recursive: true, force: true });
    });

    test("falls back to capability-bound host URLs when no env or file override", () => {
      const cfg = resolveKnowledgeConfig({}, {});
      expect(cfg.vectorStore.url).toBe("http://fixturehost:6333");
      expect(cfg.embeddings.baseUrl).toBe("http://fixturehost:11434");
    });
  });
});

describe("resolveKnowledgeConfig — env-var fallback", () => {
  test("env vars override built-in defaults when no file", () => {
    const cfg = resolveKnowledgeConfig(
      {},
      {
        QDRANT_URL: "http://envhost:6333",
        QDRANT_COLLECTION: "env-coll",
        EMBEDDING_BASE_URL: "http://envhost:11434",
        EMBEDDING_MODEL: "env-model",
        EMBEDDING_TIMEOUT_MS: "9000",
      },
    );
    expect(cfg.vectorStore.url).toBe("http://envhost:6333");
    expect(cfg.vectorStore.collection).toBe("env-coll");
    expect(cfg.embeddings.baseUrl).toBe("http://envhost:11434");
    expect(cfg.embeddings.model).toBe("env-model");
    expect(cfg.embeddings.timeoutMs).toBe(9000);
  });

  test("malformed EMBEDDING_TIMEOUT_MS falls back to built-in default", () => {
    const cfg = resolveKnowledgeConfig({}, { EMBEDDING_TIMEOUT_MS: "not-a-number" });
    expect(cfg.embeddings.timeoutMs).toBe(5000);
  });
});

describe("resolveKnowledgeConfig — file-wins-over-env", () => {
  test("file values shadow env vars", () => {
    const cfg = resolveKnowledgeConfig(
      {
        vectorStore: { provider: "qdrant", url: "http://filehost:6333", collection: "file-coll" },
        embeddings: { provider: "ollama", baseUrl: "http://filehost:11434", model: "file-model" },
      },
      {
        QDRANT_URL: "http://envhost:6333",
        EMBEDDING_BASE_URL: "http://envhost:11434",
        EMBEDDING_MODEL: "env-model",
      },
    );
    expect(cfg.vectorStore.url).toBe("http://filehost:6333");
    expect(cfg.vectorStore.collection).toBe("file-coll");
    expect(cfg.embeddings.baseUrl).toBe("http://filehost:11434");
    expect(cfg.embeddings.model).toBe("file-model");
  });

  test("partial file leaves untouched fields to env / default", () => {
    _setCapabilitiesRuntimeForTesting(null);
    const cfg = resolveKnowledgeConfig(
      { embeddings: { provider: "ollama", model: "only-model" } },
      { QDRANT_URL: "http://envhost:6333" },
    );
    expect(cfg.vectorStore.url).toBe("http://envhost:6333"); // env survives
    expect(cfg.embeddings.model).toBe("only-model");
    expect(cfg.embeddings.baseUrl).toBe(""); // no env / no binding → empty default
  });

  test("explicit null apiKey is preserved (not coerced to default)", () => {
    const cfg = resolveKnowledgeConfig(
      { vectorStore: { provider: "qdrant", apiKey: null } },
      {},
    );
    expect(cfg.vectorStore.apiKey).toBeNull();
  });
});
