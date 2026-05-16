import { describe, it, expect, beforeEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createResolver } from "../../../services/capabilities/resolver.js";
import { createBreaker } from "../../../services/capabilities/breaker.js";
import { createHostStore } from "../../../services/hosts/hostStore.js";
import { createBindingHistory } from "../../../services/hosts/bindingHistory.js";
import { createBindingStore } from "../../../services/hosts/bindingStore.js";
import { _resetProvidersForTesting } from "../../../services/providers/registry.js";
import { CapabilityUnboundError } from "../../../services/capabilities/errors.js";

// Regression pin for the no-Ollama beta path. The bundle ships without
// embeddings, so callers (memory store, summarizer, ...) MUST be able to
// degrade gracefully by checking `tryGetClient(...) === null` rather than
// catching exceptions. This file freezes that contract.

function freshFs(): { dir: string; hostsPath: string; bindingsPath: string; historyPath: string } {
  const dir = mkdtempSync(join(tmpdir(), "resolver-degraded-"));
  return {
    dir,
    hostsPath: join(dir, "hosts.json"),
    bindingsPath: join(dir, "bindings.json"),
    historyPath: join(dir, "history.json"),
  };
}

describe("resolver degraded paths (no-Ollama beta)", () => {
  beforeEach(() => _resetProvidersForTesting());

  it("tryGetClient returns null (does not throw) when capability has no binding", () => {
    const { hostsPath, bindingsPath, historyPath, dir } = freshFs();
    try {
      const hosts = createHostStore(hostsPath);
      const bindings = createBindingStore({ bindingsPath, history: createBindingHistory(historyPath) });
      const breaker = createBreaker({ now: () => 0 });
      const r = createResolver({ hosts, bindings, breaker });
      expect(() => r.tryGetClient("embed")).not.toThrow();
      expect(r.tryGetClient("embed")).toBeNull();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("tryGetClient returns null when bound host doesn't exist", () => {
    const { hostsPath, bindingsPath, historyPath, dir } = freshFs();
    try {
      const hosts = createHostStore(hostsPath);
      const bindings = createBindingStore({ bindingsPath, history: createBindingHistory(historyPath) });
      bindings.set("embed", { hostId: "ghost", providerId: "ollama" });
      const breaker = createBreaker({ now: () => 0 });
      const r = createResolver({ hosts, bindings, breaker });
      expect(() => r.tryGetClient("embed")).not.toThrow();
      expect(r.tryGetClient("embed")).toBeNull();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("getClient (non-try variant) still throws CapabilityUnboundError when unbound", () => {
    const { hostsPath, bindingsPath, historyPath, dir } = freshFs();
    try {
      const hosts = createHostStore(hostsPath);
      const bindings = createBindingStore({ bindingsPath, history: createBindingHistory(historyPath) });
      const breaker = createBreaker({ now: () => 0 });
      const r = createResolver({ hosts, bindings, breaker });
      expect(() => r.getClient("embed")).toThrow(CapabilityUnboundError);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
