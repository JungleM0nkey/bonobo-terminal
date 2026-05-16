import { describe, it, expect, beforeEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createResolver } from "../../../services/capabilities/resolver.js";
import { createBreaker } from "../../../services/capabilities/breaker.js";
import { createHostStore } from "../../../services/hosts/hostStore.js";
import { createBindingHistory } from "../../../services/hosts/bindingHistory.js";
import { createBindingStore } from "../../../services/hosts/bindingStore.js";
import {
  _resetProvidersForTesting,
  registerProvider,
} from "../../../services/providers/registry.js";
import { CapabilityOfflineError } from "../../../services/capabilities/errors.js";
import type {
  CapabilityProvider,
  ServiceHandle,
  CapabilityClient,
} from "../../../services/providers/types.js";
import type { CapabilityId, BindingRecord } from "../../../services/capabilities/types.js";

const sentinel = {};

function makeStub(id: string): CapabilityProvider {
  return {
    id, label: id, defaultPort: 0,
    offers: ["chat", "vision-input"],
    meta: {},
    async probe() { return null; },
    async listResources() { return []; },
    client<C extends CapabilityId>(
      _host: ServiceHandle,
      _capability: C,
      _binding: BindingRecord,
    ): CapabilityClient<C> {
      return sentinel as CapabilityClient<C>;
    },
  };
}

function freshFs() {
  const dir = mkdtempSync(join(tmpdir(), "resolver-offline-"));
  return { dir,
    hostsPath: join(dir, "hosts.json"),
    bindingsPath: join(dir, "bindings.json"),
    historyPath: join(dir, "history.json"),
  };
}

describe("resolver offline forks", () => {
  beforeEach(() => _resetProvidersForTesting());

  it("throws CapabilityOfflineError when binding hostId does not exist", () => {
    const fs = freshFs();
    try {
      registerProvider(makeStub("ollama"));
      const hosts = createHostStore(fs.hostsPath);
      const bindings = createBindingStore({ bindingsPath: fs.bindingsPath, history: createBindingHistory(fs.historyPath) });
      bindings.set("vision", { hostId: "missing-host", providerId: "ollama" });
      const breaker = createBreaker({ now: () => 0 });
      const r = createResolver({ hosts, bindings, breaker });
      expect(() => r.getClient("vision")).toThrow(CapabilityOfflineError);
    } finally { rmSync(fs.dir, { recursive: true, force: true }); }
  });

  it("throws CapabilityOfflineError when bound service is disabled or absent on host", () => {
    const fs = freshFs();
    try {
      registerProvider(makeStub("ollama"));
      const hosts = createHostStore(fs.hostsPath);
      hosts.upsert({
        id: "h1", label: "H1", hostname: "x", createdAt: "1",
        services: [{ providerId: "ollama", port: 11434, enabled: false, auth: null }],
      });
      const bindings = createBindingStore({ bindingsPath: fs.bindingsPath, history: createBindingHistory(fs.historyPath) });
      bindings.set("vision", { hostId: "h1", providerId: "ollama" });
      const breaker = createBreaker({ now: () => 0 });
      const r = createResolver({ hosts, bindings, breaker });
      expect(() => r.getClient("vision")).toThrow(CapabilityOfflineError);
    } finally { rmSync(fs.dir, { recursive: true, force: true }); }
  });

  it("throws CapabilityOfflineError when provider is not registered", () => {
    const fs = freshFs();
    try {
      // Note: no registerProvider call — registry is empty after beforeEach reset
      const hosts = createHostStore(fs.hostsPath);
      hosts.upsert({
        id: "h1", label: "H1", hostname: "x", createdAt: "1",
        services: [{ providerId: "ghost", port: 0, enabled: true, auth: null }],
      });
      const bindings = createBindingStore({ bindingsPath: fs.bindingsPath, history: createBindingHistory(fs.historyPath) });
      bindings.set("vision", { hostId: "h1", providerId: "ghost" });
      const breaker = createBreaker({ now: () => 0 });
      const r = createResolver({ hosts, bindings, breaker });
      expect(() => r.getClient("vision")).toThrow(CapabilityOfflineError);
    } finally { rmSync(fs.dir, { recursive: true, force: true }); }
  });
});
